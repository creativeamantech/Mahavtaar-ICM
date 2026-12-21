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
    <div className="fixed inset-0 z-40 flex justify-end" role="dialog" aria-modal="true" aria-label={title}>
      <div
        className="fixed inset-0 bg-slate-950/45 transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        style={{ boxShadow: 'var(--shadow-overlay)' }}
        className={`relative z-50 h-full ${widthClass} bg-[var(--bg-surface)] border-l border-[var(--border-default)] flex flex-col max-w-full`}
      >
        <div className="px-5 py-4 border-b border-[var(--border-default)] flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            {subtitle && (
              <div className="text-[12px] text-[var(--text-muted)] truncate">{subtitle}</div>
            )}
            <h2 className="text-[18px] font-semibold text-[var(--text-primary)] m-0 truncate">
              {title}
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {headerActions}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close drawer"
              className="focus-ring min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-[6px] border border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {tabs && tabs.length > 0 && (
          <div
            role="tablist"
            className="flex items-center gap-1 px-5 border-b border-[var(--border-default)] overflow-x-auto shrink-0"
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
                  className={`focus-ring px-3 py-2.5 text-[13px] font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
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

        <div className="flex-1 overflow-y-auto p-5">{children}</div>

        {footer && (
          <div className="px-5 py-3.5 border-t border-[var(--border-default)] bg-[var(--bg-canvas)] flex items-center justify-end gap-2 shrink-0">
            {footer}
          </div>
        )}
      </aside>
    </div>
  );
}
