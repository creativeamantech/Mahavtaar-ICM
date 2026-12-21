import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastKind = 'success' | 'error' | 'info';

export interface ToastItem {
  id: string;
  kind: ToastKind;
  title: string;
  message?: string;
  requestId?: string;
}

interface ToastContextValue {
  pushToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: string) => {
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastItem, 'id'>) => {
      const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setItems((prev) => [...prev, { ...toast, id }]);
      if (toast.kind !== 'error') {
        setTimeout(() => {
          setItems((prev) => prev.filter((t) => t.id !== id));
        }, 4200);
      }
    },
    []
  );

  return (
    <ToastContext.Provider value={{ pushToast, dismissToast }}>
      {children}
      <div
        aria-live="polite"
        className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-[380px] w-[calc(100vw-2rem)] pointer-events-none"
      >
        {items.map((item) => {
          const isError = item.kind === 'error';
          const isSuccess = item.kind === 'success';
          return (
            <div
              key={item.id}
              role={isError ? 'alert' : 'status'}
              style={{ boxShadow: 'var(--shadow-overlay)' }}
              className="pointer-events-auto bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-[8px] p-3.5 flex items-start gap-3"
            >
              <span
                style={{
                  color: isError
                    ? 'var(--status-danger-fg)'
                    : isSuccess
                      ? 'var(--status-ok-fg)'
                      : 'var(--status-info-fg)',
                }}
                className="mt-0.5 shrink-0"
              >
                {isError ? (
                  <AlertCircle className="w-4 h-4" aria-hidden="true" />
                ) : isSuccess ? (
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Info className="w-4 h-4" aria-hidden="true" />
                )}
              </span>
              <div className="flex-1 min-w-0">
                <div className="text-[13px] font-semibold text-[var(--text-primary)]">{item.title}</div>
                {item.message && (
                  <p className="text-[12px] text-[var(--text-muted)] mt-0.5 mb-0">{item.message}</p>
                )}
                {item.requestId && (
                  <p className="text-[11px] font-mono text-[var(--text-muted)] mt-1 mb-0">
                    Ref: {item.requestId}
                  </p>
                )}
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => dismissToast(item.id)}
                className="focus-ring p-1 rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
