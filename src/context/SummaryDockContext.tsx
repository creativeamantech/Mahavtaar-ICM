import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import type { FilterSummaryMeta } from '../types/domain';

export interface SummaryDockQuickAction {
  id: string;
  label: string;
  variant?: 'primary' | 'secondary' | 'ghost';
  disabled?: boolean;
  onClick: () => void;
}

export interface SummaryDockPayload {
  title: string;
  subtitle?: string;
  summary: FilterSummaryMeta | null;
  activeFilterLabels?: string[];
  quickActions?: SummaryDockQuickAction[];
}

interface SummaryDockContextValue {
  payload: SummaryDockPayload | null;
  setSummaryDock: (next: SummaryDockPayload | null) => void;
  clearSummaryDock: () => void;
}

const SummaryDockContext = createContext<SummaryDockContextValue | null>(null);

export function SummaryDockProvider({ children }: { children: ReactNode }) {
  const [payload, setPayload] = useState<SummaryDockPayload | null>(null);

  const setSummaryDock = useCallback((next: SummaryDockPayload | null) => {
    setPayload(next);
  }, []);

  const clearSummaryDock = useCallback(() => {
    setPayload(null);
  }, []);

  return (
    <SummaryDockContext.Provider value={{ payload, setSummaryDock, clearSummaryDock }}>
      {children}
    </SummaryDockContext.Provider>
  );
}

export function useSummaryDock() {
  const ctx = useContext(SummaryDockContext);
  if (!ctx) {
    throw new Error('useSummaryDock must be used within SummaryDockProvider');
  }
  return ctx;
}
