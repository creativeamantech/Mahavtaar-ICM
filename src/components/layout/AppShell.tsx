import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  ArrowRightLeft,
  Briefcase,
  Building2,
  ChevronLeft,
  ChevronRight,
  Component,
  FileBarChart2,
  FileClock,
  Home,
  IndianRupee,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  RotateCcw,
  Search,
  Shuffle,
  Sun,
  Upload,
  UploadCloud,
  User,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiRequest } from '../../lib/api';
import { getInitials } from '../../lib/format';
import type { QueueCounts } from '../../types/domain';
import { CommandPalette } from './CommandPalette';

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  badge?: number;
}

const SIDEBAR_STORAGE_KEY = 'mahavtaar_sidebar_collapsed';

export function AppShell({ children }: { children: ReactNode }) {
  const { user, organization, authorizedClients, selectedClientId, setSelectedClientId, logout } =
    useAuth();
  const { preference, setThemePreference } = useTheme();
  const location = useLocation();

  const [collapsed, setCollapsed] = useState<boolean>(
    () => localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1'
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [queueCounts, setQueueCounts] = useState<QueueCounts>({
    pending_releases: 0,
    ready_to_assign: 0,
    pending_transfers: 0,
    pending_payments: 0,
    unattributed_payments: 0,
    active_rollbacks: 0,
  });

  const refreshQueueCounts = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiRequest<QueueCounts>('/queues/counts');
      setQueueCounts(res.data);
    } catch {
      // Non-fatal
    }
  }, [user]);

  useEffect(() => {
    refreshQueueCounts();
  }, [refreshQueueCounts, location.pathname]);

  useEffect(() => {
    const onUpdated = () => refreshQueueCounts();
    window.addEventListener('mahavtaar:queues-updated', onUpdated);
    return () => window.removeEventListener('mahavtaar:queues-updated', onUpdated);
  }, [refreshQueueCounts]);

  useEffect(() => {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? '1' : '0');
  }, [collapsed]);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const isManagement = user?.role === 'MANAGEMENT';

  const navGroups = useMemo(() => {
    if (isManagement) {
      const mainItems: NavItem[] = [
        { to: '/', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4 shrink-0" /> },
        { to: '/cases', label: 'Case Register', icon: <Briefcase className="w-4 h-4 shrink-0" /> },
        { to: '/allocation', label: 'Allocation Engine', icon: <Shuffle className="w-4 h-4 shrink-0" /> },
        {
          to: '/payments',
          label: 'Payments & Collections',
          icon: <IndianRupee className="w-4 h-4 shrink-0" />,
          badge: queueCounts.pending_payments + queueCounts.unattributed_payments,
        },
        {
          to: '/reports',
          label: 'Collection Reports',
          icon: <FileBarChart2 className="w-4 h-4 shrink-0" />,
        },
      ];

      const opsItems: NavItem[] = [
        {
          to: '/transfers',
          label: 'Transfers',
          icon: <ArrowRightLeft className="w-4 h-4 shrink-0" />,
          badge: queueCounts.pending_transfers,
        },
        {
          to: '/releases',
          label: 'Release Requests',
          icon: <UploadCloud className="w-4 h-4 shrink-0" />,
          badge: queueCounts.pending_releases,
        },
        {
          to: '/releases?tab=ready',
          label: 'Ready to Assign',
          icon: <Layers className="w-4 h-4 shrink-0" />,
          badge: queueCounts.ready_to_assign,
        },
        {
          to: '/rollback',
          label: 'Rollback',
          icon: <RotateCcw className="w-4 h-4 shrink-0" />,
          badge: queueCounts.active_rollbacks,
        },
        { to: '/employees', label: 'Employees', icon: <Users className="w-4 h-4 shrink-0" /> },
        { to: '/imports', label: 'Master Imports', icon: <Upload className="w-4 h-4 shrink-0" /> },
        { to: '/clients', label: 'Clients', icon: <Building2 className="w-4 h-4 shrink-0" /> },
        { to: '/audit', label: 'Audit Log', icon: <FileClock className="w-4 h-4 shrink-0" /> },
      ];

      if (organization?.is_demo) {
        opsItems.push({
          to: '/design-system',
          label: 'Design System',
          icon: <Component className="w-4 h-4 shrink-0" />,
        });
      }

      return [
        { heading: 'Main', items: mainItems },
        { heading: 'Operations & Admin', items: opsItems },
      ];
    }

    return [
      {
        heading: 'Employee Workspace',
        items: [
          { to: '/employee', label: 'Home', icon: <Home className="w-4 h-4 shrink-0" /> },
          { to: '/my-cases', label: 'My Cases', icon: <Briefcase className="w-4 h-4 shrink-0" /> },
          {
            to: '/transfers',
            label: 'Transfers',
            icon: <ArrowRightLeft className="w-4 h-4 shrink-0" />,
            badge: queueCounts.pending_transfers,
          },
          {
            to: '/payments',
            label: 'Collection',
            icon: <IndianRupee className="w-4 h-4 shrink-0" />,
          },
          {
            to: '/releases',
            label: 'Release Requests',
            icon: <UploadCloud className="w-4 h-4 shrink-0" />,
            badge: queueCounts.pending_releases,
          },
          {
            to: '/rollback',
            label: 'Rollback Cases',
            icon: <RotateCcw className="w-4 h-4 shrink-0" />,
            badge: queueCounts.active_rollbacks,
          },
          {
            to: '/clients',
            label: 'Authorized Clients',
            icon: <Building2 className="w-4 h-4 shrink-0" />,
          },
          {
            to: '/profile',
            label: 'Profile',
            icon: <User className="w-4 h-4 shrink-0" />,
          },
        ],
      },
    ];
  }, [isManagement, organization?.is_demo, queueCounts]);

  const breadcrumbTitle = useMemo(() => {
    const path = location.pathname;
    if (path === '/') return 'Overview';
    if (path.startsWith('/cases')) return 'Case Register';
    if (path.startsWith('/allocation')) return 'Allocation Engine';
    if (path.startsWith('/releases')) {
      if (isManagement && location.search.includes('tab=ready')) return 'Ready to Assign';
      return isManagement ? 'Release Requests' : 'My Releases';
    }
    if (path.startsWith('/transfers')) return 'Transfers';
    if (path.startsWith('/payments')) return isManagement ? 'Payments & Collections' : 'Collection';
    if (path.startsWith('/reports')) return 'Collection Reports';
    if (path.startsWith('/rollback')) return isManagement ? 'Rollback Management' : 'My Rollback Cases';
    if (path.startsWith('/imports')) return 'Master Imports';
    if (path.startsWith('/my-cases')) return 'My Cases';
    if (path.startsWith('/profile')) return 'Profile';
    if (path.startsWith('/clients')) return isManagement ? 'Clients' : 'Authorized Clients';
    if (path.startsWith('/employees')) return 'Employees';
    if (path.startsWith('/audit')) return 'Audit Log';
    if (path.startsWith('/design-system')) return 'Design System';
    if (path.startsWith('/employee')) return 'Home';
    return 'Workspace';
  }, [location.pathname, location.search, isManagement]);

  const handleCycleTheme = async () => {
    const next = preference === 'light' ? 'dark' : preference === 'dark' ? 'system' : 'light';
    setThemePreference(next);
    try {
      await apiRequest('/auth/preferences', {
        method: 'PATCH',
        body: { theme_preference: next },
      });
    } catch {
      // Non-blocking preference sync
    }
  };

  const ThemeIcon = preference === 'light' ? Sun : preference === 'dark' ? Moon : Monitor;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[var(--bg-surface)] border-r border-[var(--border-default)]">
      {/* Organization mark */}
      <div className="h-14 px-3.5 flex items-center justify-between gap-2 border-b border-[var(--border-default)] shrink-0">
        <Link
          to={isManagement ? '/' : '/employee'}
          className="focus-ring flex items-center gap-2.5 min-w-0 no-underline text-[var(--text-primary)]"
        >
          <span
            style={{ backgroundColor: 'var(--brand-primary)', color: 'var(--brand-on-primary)' }}
            className="w-8 h-8 rounded-[8px] inline-flex items-center justify-center font-semibold text-[15px] shrink-0 relative"
          >
            M
            <span
              style={{ backgroundColor: 'var(--brand-accent)' }}
              className="w-1.5 h-1.5 rounded-full absolute -top-0.5 -right-0.5"
              aria-hidden="true"
            />
          </span>
          {!collapsed && (
            <span className="min-w-0">
              <span className="block text-[14px] font-semibold truncate leading-tight">
                {organization?.name ?? 'Mahavtaar'}
              </span>
              <span className="block text-[11px] text-[var(--text-muted)] truncate">
                Case Manager
              </span>
            </span>
          )}
        </Link>

        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="hidden lg:inline-flex focus-ring p-1.5 rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
        >
          {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
        </button>

        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden focus-ring p-1.5 rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Navigation items */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3 flex flex-col gap-4" aria-label="Main navigation">
        {navGroups.map((group) => (
          <div key={group.heading} className="flex flex-col gap-1">
            {!collapsed && (
              <div className="px-2.5 py-1 text-[11px] font-semibold text-[var(--text-muted)]">
                {group.heading}
              </div>
            )}
            {group.items.map((item) => {
              const isActive =
                item.to === '/'
                  ? location.pathname === '/'
                  : item.to === '/releases?tab=ready'
                    ? location.pathname === '/releases' && location.search.includes('tab=ready')
                    : item.to === '/releases'
                      ? location.pathname === '/releases' && !location.search.includes('tab=ready')
                      : location.pathname.startsWith(item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  title={collapsed ? item.label : undefined}
                  className={`focus-ring flex items-center justify-between gap-2 px-2.5 min-h-[40px] rounded-[6px] text-[13px] font-medium whitespace-nowrap transition-colors no-underline ${
                    isActive
                      ? 'bg-[var(--brand-tint)] text-[var(--brand-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    {item.icon}
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </span>
                  {!collapsed && typeof item.badge === 'number' && item.badge > 0 && (
                    <span
                      style={{
                        backgroundColor: isActive ? 'var(--brand-primary)' : 'var(--bg-muted)',
                        color: isActive ? 'var(--brand-on-primary)' : 'var(--text-primary)',
                      }}
                      className="px-1.5 py-0.5 rounded-[4px] text-[11px] font-semibold tabular-nums shrink-0"
                    >
                      {item.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Bottom User Card */}
      <div className="p-2.5 border-t border-[var(--border-default)] shrink-0">
        <div className="flex items-center gap-2.5 p-1.5 rounded-[6px]">
          <span
            style={{ backgroundColor: 'var(--brand-tint)', color: 'var(--brand-primary)' }}
            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[12px] font-semibold shrink-0"
          >
            {getInitials(user?.full_name ?? 'User')}
          </span>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                {user?.full_name}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] truncate">
                {user?.role === 'MANAGEMENT' ? 'Management' : 'Employee'} · {user?.employee_code}
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={logout}
            title="Sign out"
            aria-label="Sign out"
            className="focus-ring p-1.5 rounded-[6px] text-[var(--text-muted)] hover:text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)] cursor-pointer shrink-0"
          >
            <LogOut className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 transition-all duration-150 ${
          collapsed ? 'w-[72px]' : 'w-[256px]'
        }`}
      >
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[264px] max-w-[85vw] h-full">{sidebarContent}</aside>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar (56px sticky) */}
        <header className="sticky top-0 z-30 h-14 bg-[var(--bg-surface)] border-b border-[var(--border-default)] px-3 sm:px-5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden focus-ring min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-[6px] border border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>

            <nav aria-label="Breadcrumb" className="hidden sm:flex items-center gap-1.5 text-[13px] min-w-0">
              <span className="text-[var(--text-muted)] truncate">{organization?.code}</span>
              <span className="text-[var(--text-muted)]" aria-hidden="true">/</span>
              <span className="font-medium text-[var(--text-primary)] truncate">
                {breadcrumbTitle}
              </span>
            </nav>
          </div>

          {/* Global Search Trigger */}
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="focus-ring flex-1 max-w-[380px] min-h-[36px] px-3 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)] hover:border-[var(--border-strong)] flex items-center justify-between gap-2 text-[13px] text-[var(--text-muted)] cursor-pointer min-w-0"
          >
            <span className="flex items-center gap-2 min-w-0 truncate">
              <Search className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">Search Agreement ID, customer, mobile…</span>
            </span>
            <kbd className="hidden md:inline-block text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-default)] text-[var(--text-muted)] shrink-0">
              Ctrl K
            </kbd>
          </button>

          {/* Right Utilities */}
          <div className="flex items-center gap-2 shrink-0">
            <select
              aria-label="Active client scope"
              value={selectedClientId}
              onChange={(e) => {
                const v = e.target.value;
                setSelectedClientId(v === 'ALL' ? 'ALL' : Number(v));
              }}
              className="hidden md:block focus-ring min-h-[36px] max-w-[190px] px-2.5 py-1 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-default)] text-[var(--text-primary)]"
            >
              <option value="ALL">All authorized clients ({authorizedClients.length})</option>
              {authorizedClients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            {organization?.is_demo && (
              <span
                title="You are viewing synthetic Demo Organization data. Production data is strictly isolated."
                style={{
                  color: 'var(--status-warn-fg)',
                  backgroundColor: 'var(--status-warn-bg)',
                }}
                className="px-2 py-1 rounded-[6px] text-[11px] font-semibold whitespace-nowrap shrink-0"
              >
                DEMO DATA
              </span>
            )}

            <button
              type="button"
              onClick={handleCycleTheme}
              title={`Theme: ${preference} (click to switch)`}
              aria-label={`Switch theme (current: ${preference})`}
              className="focus-ring min-h-[36px] min-w-[36px] px-2 inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer text-[12px]"
            >
              <ThemeIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="hidden xl:inline capitalize">{preference}</span>
            </button>
          </div>
        </header>

        {/* Demo Organization Notice Strip */}
        {organization?.is_demo && (
          <div
            style={{
              backgroundColor: 'var(--status-warn-bg)',
              color: 'var(--status-warn-fg)',
              borderColor: 'var(--border-default)',
            }}
            className="px-4 sm:px-6 py-1.5 border-b text-[12px] flex flex-wrap items-center justify-between gap-2"
          >
            <span>
              <strong>Demo Organization Active:</strong> Showing synthetic sample portfolios,
              cases, clients, and employees for evaluation.
            </span>
            <span className="opacity-85">Time zone: Asia/Kolkata (IST)</span>
          </div>
        )}

        {/* Viewport */}
        <main className="flex-1 p-4 sm:p-6 max-w-full overflow-x-hidden">{children}</main>
      </div>

      {/* Employee Mobile Bottom Navigation (< md): Exact 5 M3 Tabs */}
      {!isManagement && (
        <nav
          aria-label="Employee mobile navigation"
          className="md:hidden fixed bottom-0 inset-x-0 z-30 h-14 bg-[var(--bg-surface)] border-t border-[var(--border-default)] grid grid-cols-5"
        >
          {[
            { to: '/employee', label: 'Home', icon: <Home className="w-4 h-4" /> },
            { to: '/my-cases', label: 'My Cases', icon: <Briefcase className="w-4 h-4" /> },
            {
              to: '/transfers',
              label: 'Transfers',
              icon: <ArrowRightLeft className="w-4 h-4" />,
              badge: queueCounts.pending_transfers,
            },
            { to: '/payments', label: 'Collection', icon: <IndianRupee className="w-4 h-4" /> },
            { to: '/profile', label: 'Profile', icon: <User className="w-4 h-4" /> },
          ].map((tab) => {
            const active = location.pathname.startsWith(tab.to);
            return (
              <Link
                key={tab.to}
                to={tab.to}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium no-underline ${
                  active ? 'text-[var(--brand-primary)]' : 'text-[var(--text-muted)]'
                }`}
              >
                <span className="relative">
                  {tab.icon}
                  {typeof tab.badge === 'number' && tab.badge > 0 && (
                    <span
                      style={{ backgroundColor: 'var(--brand-accent)' }}
                      className="absolute -top-1 -right-2 min-w-[14px] h-[14px] px-0.5 rounded-full text-[9px] font-bold text-white inline-flex items-center justify-center tabular-nums"
                    >
                      {tab.badge}
                    </span>
                  )}
                </span>
                <span>{tab.label}</span>
              </Link>
            );
          })}
        </nav>
      )}

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
