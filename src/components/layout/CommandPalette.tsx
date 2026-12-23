import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Briefcase, Building2, Compass, Search, Users, X, Zap } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/api';
import { formatINR } from '../../lib/format';

interface SearchResponse {
  cases: Array<{
    id: number;
    agreement_id: string;
    customer_name: string;
    mobile_number: string;
    city: string;
    bucket: string;
    principal_outstanding: string;
    case_status: string;
  }>;
  clients: Array<{ id: number; name: string; code: string; status: string }>;
  users: Array<{
    id: number;
    full_name: string;
    employee_code: string;
    city: string | null;
    role: string;
    status: string;
  }>;
}

interface PaletteItem {
  id: string;
  group: 'Cases' | 'Quick Actions' | 'Navigation' | 'Clients' | 'Employees';
  label: string;
  meta?: string;
  onSelect: () => void;
}

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const navigate = useNavigate();
  const { user, organization, setSelectedClientId } = useAuth();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResponse>({ cases: [], clients: [], users: [] });
  const [searching, setSearching] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setResults({ cases: [], clients: [], users: [] });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await apiRequest<SearchResponse>(
          `/search?q=${encodeURIComponent(trimmed)}`,
          { signal: controller.signal }
        );
        setResults(res.data);
      } catch {
        // Ignore aborted or transient search errors
      } finally {
        setSearching(false);
      }
    }, 150);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, open]);

  const items = useMemo<PaletteItem[]>(() => {
    const isMgmt = user?.role === 'MANAGEMENT';
    const qLower = query.trim().toLowerCase();

    const navItems: PaletteItem[] = isMgmt
      ? [
          {
            id: 'nav-overview',
            group: 'Navigation',
            label: 'Management Dashboard & Intelligence',
            meta: '17 KPIs, cascading hierarchy drill-down, charts & intelligence feed',
            onSelect: () => navigate('/'),
          },
          {
            id: 'nav-cases',
            group: 'Navigation',
            label: 'Case Register',
            meta: 'Search, filter, ownership depth, saved views & 360° drawer',
            onSelect: () => navigate('/cases'),
          },
          {
            id: 'nav-telecalling',
            group: 'Navigation',
            label: 'Telecalling Queue & 3-Contact Feedback',
            meta: 'Main, REF 1 & REF 2 structured calling workspace and auto-release tags',
            onSelect: () => navigate('/telecalling'),
          },
          {
            id: 'nav-ownership-ledger',
            group: 'Navigation',
            label: 'Case Ownership & Handover Ledger',
            meta: 'Dates held (From/To IST), handover count, multi-owner & never-assigned audit',
            onSelect: () => navigate('/ownership-ledger'),
          },
          {
            id: 'nav-allocation',
            group: 'Navigation',
            label: 'Smart Distribution Engine',
            meta: '12 allocation methods, bulk upload/paste & history',
            onSelect: () => navigate('/allocation'),
          },
          {
            id: 'nav-releases',
            group: 'Navigation',
            label: 'Releases & Ready-to-Assign Pool',
            meta: 'Approve releases, inspect pool ageing & shuffle history',
            onSelect: () => navigate('/releases'),
          },
          {
            id: 'nav-transfers',
            group: 'Navigation',
            label: 'Case Transfers',
            meta: 'Pending management transfer approvals & direct reassignment',
            onSelect: () => navigate('/transfers'),
          },
          {
            id: 'nav-payments',
            group: 'Navigation',
            label: 'Payments & Collections',
            meta: 'Paid/Unpaid decisions, timestamp attribution, reversals & settlement',
            onSelect: () => navigate('/payments'),
          },
          {
            id: 'nav-reports',
            group: 'Navigation',
            label: '29 Collection & Pivot Reports Hub',
            meta: 'Portfolio, EMI resolution, ownership, attribution & Excel Pivot Master CSV export',
            onSelect: () => navigate('/reports'),
          },
          {
            id: 'nav-reassign-paid',
            group: 'Navigation',
            label: 'Reassign Paid Cases',
            meta: 'Reassign previously Paid cases for follow-up collection without altering credit',
            onSelect: () => navigate('/reassign-paid-cases'),
          },
          {
            id: 'nav-imports',
            group: 'Navigation',
            label: 'Master Allocation Imports',
            meta: 'Upload bank spreadsheets & inspect attribute diffs',
            onSelect: () => navigate('/imports'),
          },
          {
            id: 'nav-clients',
            group: 'Navigation',
            label: 'Clients',
            meta: 'Manage financial clients & transfer rules',
            onSelect: () => navigate('/clients'),
          },
          {
            id: 'nav-employees',
            group: 'Navigation',
            label: 'Employees',
            meta: 'Manage users, roles, capacity & client access',
            onSelect: () => navigate('/employees'),
          },
          {
            id: 'nav-audit',
            group: 'Navigation',
            label: 'Audit Log',
            meta: 'Immutable security & change trail',
            onSelect: () => navigate('/audit'),
          },
        ]
      : [
          {
            id: 'nav-emp-home',
            group: 'Navigation',
            label: 'Home',
            meta: 'Employee profile & authorized scope',
            onSelect: () => navigate('/employee'),
          },
          {
            id: 'nav-my-cases',
            group: 'Navigation',
            label: 'My Cases',
            meta: 'Assigned loan accounts & field feedback',
            onSelect: () => navigate('/my-cases'),
          },
          {
            id: 'nav-emp-telecalling',
            group: 'Navigation',
            label: 'Telecalling Queue & 3-Contact Feedback',
            meta: 'Main, REF 1 & REF 2 calling queue and structured dispositions',
            onSelect: () => navigate('/telecalling'),
          },
          {
            id: 'nav-emp-releases',
            group: 'Navigation',
            label: 'My Release Requests',
            meta: 'Submitted releases & clarification replies',
            onSelect: () => navigate('/releases'),
          },
          {
            id: 'nav-emp-transfers',
            group: 'Navigation',
            label: 'Case Transfers',
            meta: 'Accept incoming transfers & view outgoing requests',
            onSelect: () => navigate('/transfers'),
          },
          {
            id: 'nav-emp-payments',
            group: 'Navigation',
            label: 'My Collections',
            meta: 'Attributed DAC, ECS & SPECIAL payments (read-only)',
            onSelect: () => navigate('/payments'),
          },
          {
            id: 'nav-clients',
            group: 'Navigation',
            label: 'Authorized Clients',
            meta: 'View clients assigned to your scope',
            onSelect: () => navigate('/clients'),
          },
        ];

    if (isMgmt && organization?.is_demo) {
      navItems.push({
        id: 'nav-ds',
        group: 'Navigation',
        label: 'Design System Showcase',
        meta: 'Shared UI component states',
        onSelect: () => navigate('/design-system'),
      });
    }

    const actionItems: PaletteItem[] = isMgmt
      ? [
          {
            id: 'act-alloc-engine',
            group: 'Quick Actions',
            label: 'Launch Smart Distribution Engine',
            meta: 'Distribute unassigned or pool cases across executives',
            onSelect: () => navigate('/allocation'),
          },
          {
            id: 'act-ready-pool',
            group: 'Quick Actions',
            label: 'Open Ready-to-Assign Pool',
            meta: 'Filter released pool cases and distribute via Shuffle',
            onSelect: () => navigate('/releases?tab=ready'),
          },
          {
            id: 'act-ownership-ledger',
            group: 'Quick Actions',
            label: 'Open Case Ownership & Handover Ledger',
            meta: 'Inspect never-assigned, single-owner & multi-handover case timelines',
            onSelect: () => navigate('/ownership-ledger'),
          },
          {
            id: 'act-open-reports',
            group: 'Quick Actions',
            label: 'Open 29 Collection Reports & Export Pivot CSV',
            meta: 'Run filtered portfolio, collection, ownership & pivot master reports',
            onSelect: () => navigate('/reports'),
          },
          {
            id: 'act-upload-payments',
            group: 'Quick Actions',
            label: 'Upload Payment CSV & Reconcile',
            meta: 'Import bank payment sheets and verify Paid/Unpaid decisions',
            onSelect: () => navigate('/payments'),
          },
          {
            id: 'act-reassign-paid',
            group: 'Quick Actions',
            label: 'Reassign Paid Cases for Follow-up',
            meta: 'Select ALREADY_PAID / settled cases and assign target executive with preview',
            onSelect: () => navigate('/reassign-paid-cases?tab=eligible'),
          },
          {
            id: 'act-import-master',
            group: 'Quick Actions',
            label: 'Import Master Allocation',
            meta: 'Launch CSV/TSV upload & diff wizard',
            onSelect: () => navigate('/imports'),
          },
          {
            id: 'act-add-client',
            group: 'Quick Actions',
            label: 'Add Financial Client',
            meta: 'Opens client creation drawer',
            onSelect: () => navigate('/clients?new=1'),
          },
          {
            id: 'act-add-emp',
            group: 'Quick Actions',
            label: 'Add Employee Account',
            meta: 'Opens employee onboarding drawer',
            onSelect: () => navigate('/employees?new=1'),
          },
        ]
      : [];

    const filteredStatic = [...navItems, ...actionItems].filter(
      (i) =>
        !qLower ||
        i.label.toLowerCase().includes(qLower) ||
        (i.meta ?? '').toLowerCase().includes(qLower)
    );

    const caseItems: PaletteItem[] = (results.cases ?? []).map((cs) => ({
      id: `case-${cs.id}`,
      group: 'Cases',
      label: `${cs.agreement_id} · ${cs.customer_name}`,
      meta: `${cs.city} · ${cs.bucket} · POS ${formatINR(cs.principal_outstanding)} · ${cs.case_status}`,
      onSelect: () => navigate(isMgmt ? `/cases?caseId=${cs.id}` : `/my-cases?caseId=${cs.id}`),
    }));

    const clientItems: PaletteItem[] = results.clients.map((c) => ({
      id: `client-${c.id}`,
      group: 'Clients',
      label: c.name,
      meta: `${c.code} · ${c.status}`,
      onSelect: () => {
        setSelectedClientId(c.id);
        navigate(`/clients?q=${encodeURIComponent(c.code)}`);
      },
    }));

    const userItems: PaletteItem[] = results.users.map((u) => ({
      id: `user-${u.id}`,
      group: 'Employees',
      label: u.full_name,
      meta: `${u.employee_code} · ${u.role}${u.city ? ` · ${u.city}` : ''}`,
      onSelect: () => navigate(`/employees?q=${encodeURIComponent(u.employee_code)}`),
    }));

    return [...caseItems, ...filteredStatic, ...clientItems, ...userItems];
  }, [user?.role, organization?.is_demo, query, results, navigate, setSelectedClientId]);

  useEffect(() => {
    setActiveIndex(0);
  }, [items.length]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((idx) => (items.length > 0 ? (idx + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((idx) => (items.length > 0 ? (idx - 1 + items.length) % items.length : 0));
    } else if (e.key === 'Enter' && items[activeIndex]) {
      e.preventDefault();
      items[activeIndex].onSelect();
      onClose();
    }
  };

  const groups: Array<PaletteItem['group']> = [
    'Cases',
    'Quick Actions',
    'Navigation',
    'Clients',
    'Employees',
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4"
      role="dialog"
      aria-modal="true"
      aria-label="Global command palette"
    >
      <div className="fixed inset-0 bg-slate-950/50" onClick={onClose} aria-hidden="true" />
      <div
        style={{ boxShadow: 'var(--shadow-overlay)' }}
        className="relative z-10 w-full max-w-[580px] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[12px] overflow-hidden"
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--border-default)]">
          <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search Agreement ID, customer, mobile, clients, employees…"
            className="flex-1 bg-transparent border-0 outline-none text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
          {searching && <span className="text-[12px] text-[var(--text-muted)]">Searching…</span>}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="focus-ring p-1 rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="max-h-[380px] overflow-y-auto p-2">
          {items.length === 0 ? (
            <div className="py-10 text-center text-[13px] text-[var(--text-muted)]">
              No matching cases, pages, clients, or employees.
            </div>
          ) : (
            groups.map((group) => {
              const groupItems = items.filter((i) => i.group === group);
              if (groupItems.length === 0) return null;
              return (
                <div key={group} className="mb-2 last:mb-0">
                  <div className="px-2.5 py-1 text-[11px] font-semibold text-[var(--text-muted)]">
                    {group}
                  </div>
                  {groupItems.map((item) => {
                    const globalIdx = items.indexOf(item);
                    const isFocused = globalIdx === activeIndex;
                    const Icon =
                      group === 'Cases'
                        ? Briefcase
                        : group === 'Clients'
                          ? Building2
                          : group === 'Employees'
                            ? Users
                            : group === 'Quick Actions'
                              ? Zap
                              : Compass;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onMouseEnter={() => setActiveIndex(globalIdx)}
                        onClick={() => {
                          item.onSelect();
                          onClose();
                        }}
                        className={`w-full text-left px-3 py-2 rounded-[6px] flex items-center gap-3 cursor-pointer transition-colors ${
                          isFocused
                            ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)]'
                            : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0 opacity-80" aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                          <div className="text-[13px] font-medium truncate">{item.label}</div>
                          {item.meta && (
                            <div className="text-[12px] text-[var(--text-muted)] truncate">
                              {item.meta}
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 border-t border-[var(--border-default)] bg-[var(--bg-canvas)] flex items-center justify-between text-[11px] text-[var(--text-muted)]">
          <span>Use ↑↓ to navigate · Enter to open</span>
          <span>Esc to close</span>
        </div>
      </div>
    </div>
  );
}
