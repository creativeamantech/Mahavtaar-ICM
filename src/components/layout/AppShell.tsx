import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowRightLeft,
  Bell,
  Briefcase,
  Building2,
  CalendarDays,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Component,
  FileBarChart2,
  FileClock,
  History,
  Home,
  IndianRupee,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  PhoneCall,
  Search,
  Shuffle,
  Sun,
  Upload,
  UploadCloud,
  User,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiRequest } from '../../lib/api';
import { formatRelativeTime, getInitials } from '../../lib/format';
import type { NotificationRecord, QueueCounts } from '../../types/domain';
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
  const navigate = useNavigate();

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
    reassigned_paid_cases: 0,
  });

  // Notification Bell state
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifBusy, setNotifBusy] = useState(false);
  const notifContainerRef = useRef<HTMLDivElement | null>(null);

  const refreshQueueCounts = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiRequest<QueueCounts>('/queues/counts');
      setQueueCounts(res.data);
    } catch {
      // Non-fatal
    }
  }, [user]);

  const refreshNotifications = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiRequest<NotificationRecord[]>('/notifications');
      setNotifications(res.data);
      const countFromMeta =
        typeof res.meta?.unread_count === 'number'
          ? res.meta.unread_count
          : res.data.filter((n) => !n.is_read).length;
      setUnreadCount(countFromMeta);
    } catch {
      // Non-fatal
    }
  }, [user]);

  useEffect(() => {
    refreshQueueCounts();
    refreshNotifications();
  }, [refreshQueueCounts, refreshNotifications, location.pathname]);

  useEffect(() => {
    const onUpdated = () => {
      refreshQueueCounts();
      refreshNotifications();
    };
    window.addEventListener('mahavtaar:queues-updated', onUpdated);
    return () => window.removeEventListener('mahavtaar:queues-updated', onUpdated);
  }, [refreshQueueCounts, refreshNotifications]);

  useEffect(() => {
    if (!user) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        refreshNotifications();
      }
    }, 30000);
    return () => window.clearInterval(timer);
  }, [user, refreshNotifications]);

  useEffect(() => {
    if (!notifOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (notifContainerRef.current && !notifContainerRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNotifOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [notifOpen]);

  useEffect(() => {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? '1' : '0');
  }, [collapsed]);

  useEffect(() => {
    setMobileMenuOpen(false);
    setNotifOpen(false);
  }, [location.pathname, location.search]);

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
      const dailyCommandItems: NavItem[] = [
        { to: '/', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4 shrink-0" /> },
        { to: '/telecalling', label: 'Telecalling Queue', icon: <PhoneCall className="w-4 h-4 shrink-0" /> },
      ];

      const portfolioItems: NavItem[] = [
        { to: '/imports', label: 'Master Imports', icon: <Upload className="w-4 h-4 shrink-0" /> },
        { to: '/cases', label: 'Case Register', icon: <Briefcase className="w-4 h-4 shrink-0" /> },
      ];

      const releasesPoolItems: NavItem[] = [
        {
          to: '/releases',
          label: 'Release & Disposition Hub',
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
          to: '/transfers',
          label: 'Transfers',
          icon: <ArrowRightLeft className="w-4 h-4 shrink-0" />,
          badge: queueCounts.pending_transfers,
        },
      ];

      const allocationItems: NavItem[] = [
        { to: '/allocation', label: 'Allocation Engine', icon: <Shuffle className="w-4 h-4 shrink-0" /> },
        {
          to: '/allocation?view=ledger',
          label: 'Date-Wise Ledger',
          icon: <CalendarDays className="w-4 h-4 shrink-0" />,
        },
        { to: '/ownership-ledger', label: 'Ownership Ledger', icon: <History className="w-4 h-4 shrink-0" /> },
      ];

      const collectionsItems: NavItem[] = [
        {
          to: '/payments',
          label: 'Payments & Collections',
          icon: <IndianRupee className="w-4 h-4 shrink-0" />,
          badge: queueCounts.pending_payments + queueCounts.unattributed_payments,
        },
        {
          to: '/reassign-paid-cases',
          label: 'Reassign Paid Cases',
          icon: <UserCheck className="w-4 h-4 shrink-0" />,
          badge: queueCounts.reassigned_paid_cases,
        },
      ];

      const reportsSetupItems: NavItem[] = [
        {
          to: '/reports',
          label: 'Collection Reports',
          icon: <FileBarChart2 className="w-4 h-4 shrink-0" />,
        },
        { to: '/employees', label: 'Employees', icon: <Users className="w-4 h-4 shrink-0" /> },
        { to: '/clients', label: 'Clients', icon: <Building2 className="w-4 h-4 shrink-0" /> },
        { to: '/audit', label: 'Audit Log', icon: <FileClock className="w-4 h-4 shrink-0" /> },
      ];

      if (organization?.is_demo) {
        reportsSetupItems.push({
          to: '/design-system',
          label: 'Design System',
          icon: <Component className="w-4 h-4 shrink-0" />,
        });
      }

      return [
        { heading: '1. Daily Command', items: dailyCommandItems },
        { heading: '2. Portfolio & Calling', items: portfolioItems },
        { heading: '3. Releases & Pool', items: releasesPoolItems },
        { heading: '4. Allocation & Date Ledger', items: allocationItems },
        { heading: '5. Collections', items: collectionsItems },
        { heading: '6. Reports & Setup', items: reportsSetupItems },
      ];
    }

    return [
      {
        heading: 'Employee Workspace',
        items: [
          { to: '/employee', label: 'Home', icon: <Home className="w-4 h-4 shrink-0" /> },
          { to: '/my-cases', label: 'My Cases', icon: <Briefcase className="w-4 h-4 shrink-0" /> },
          { to: '/telecalling', label: 'Telecalling Queue', icon: <PhoneCall className="w-4 h-4 shrink-0" /> },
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
    if (path.startsWith('/telecalling')) return 'Telecalling Queue';
    if (path.startsWith('/ownership-ledger')) return 'Ownership Ledger';
    if (path.startsWith('/allocation')) {
      const sp = new URLSearchParams(location.search);
      const v = (sp.get('view') ?? '').toLowerCase();
      if (v === 'ledger') return 'Date-Wise Allocation Ledger';
      if (v === 'history') return 'Allocation History';
      return 'Allocation Engine';
    }
    if (path.startsWith('/releases')) {
      if (isManagement) {
        const sp = new URLSearchParams(location.search);
        const tab = (sp.get('tab') ?? '').toLowerCase();
        if (tab === 'ready') return 'Ready to Assign';
        if (tab === 'paid') return 'Paid Disposition Hub';
        if (tab === 'hold') return 'Hold & Restricted Hub';
        if (tab === 'shuffle') return 'Shuffle History';
        return 'Release & Disposition Hub';
      }
      return 'My Releases';
    }
    if (path.startsWith('/transfers')) return 'Transfers';
    if (path.startsWith('/payments')) return isManagement ? 'Payments & Collections' : 'Collection';
    if (path.startsWith('/reports')) return 'Collection Reports';
    if (path.startsWith('/reassign-paid-cases')) return 'Reassign Paid Cases';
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

  const handleNotificationClick = async (n: NotificationRecord) => {
    if (!n.is_read) {
      setNotifications((prev) =>
        prev.map((item) => (item.id === n.id ? { ...item, is_read: true } : item))
      );
      setUnreadCount((c) => Math.max(0, c - 1));
      try {
        await apiRequest(`/notifications/${n.id}/read`, { method: 'POST', body: {} });
      } catch {
        // Non-blocking mark-read
      }
    }
    setNotifOpen(false);
    if (n.route) {
      navigate(n.route);
    }
  };

  const handleMarkAllNotificationsRead = async () => {
    if (unreadCount === 0 || notifBusy) return;
    setNotifBusy(true);
    try {
      await apiRequest('/notifications/read-all', { method: 'POST', body: {} });
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
      setUnreadCount(0);
    } catch {
      // Non-fatal
    } finally {
      setNotifBusy(false);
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
                      : item.to === '/allocation?view=ledger'
                        ? location.pathname === '/allocation' && location.search.includes('view=ledger')
                        : item.to === '/allocation'
                          ? location.pathname === '/allocation' && !location.search.includes('view=ledger')
                          : location.pathname.startsWith(item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  title={collapsed ? item.label : undefined}
                  className={`focus-ring flex items-center justify-between gap-2 px-2.5 min-h-[38px] rounded-[6px] text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors no-underline ${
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

            {/* Notification Center Bell */}
            <div ref={notifContainerRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((o) => {
                    const next = !o;
                    if (next) refreshNotifications();
                    return next;
                  });
                }}
                aria-label={`Notifications (${unreadCount} unread)`}
                aria-expanded={notifOpen}
                className="relative focus-ring min-h-[36px] min-w-[36px] px-2 inline-flex items-center justify-center rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                <Bell className="w-4 h-4 shrink-0" aria-hidden="true" />
                {unreadCount > 0 && (
                  <span
                    style={{ backgroundColor: 'var(--status-danger-fg)', color: '#fff' }}
                    className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full text-[10px] font-bold inline-flex items-center justify-center tabular-nums"
                  >
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div
                  role="dialog"
                  aria-label="Notifications"
                  style={{ boxShadow: 'var(--shadow-overlay)' }}
                  className="absolute right-0 mt-1.5 w-[340px] max-w-[calc(100vw-24px)] z-50 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-surface)] overflow-hidden"
                >
                  <div className="px-3.5 py-2.5 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] flex items-center justify-between gap-2">
                    <div className="text-[12px] font-semibold text-[var(--text-primary)] tabular-nums">
                      Notifications {unreadCount > 0 ? `(${unreadCount} unread)` : ''}
                    </div>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={handleMarkAllNotificationsRead}
                        disabled={notifBusy}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--brand-primary)] hover:underline cursor-pointer disabled:opacity-50"
                      >
                        <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                        Mark all read
                      </button>
                    )}
                  </div>

                  {notifications.length === 0 ? (
                    <div className="px-4 py-8 text-center text-[12px] text-[var(--text-muted)]">
                      No workflow notifications yet. Release alerts, clarifications, and Ready Pool updates appear here.
                    </div>
                  ) : (
                    <div className="max-h-[380px] overflow-y-auto divide-y divide-[var(--border-default)]">
                      {notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => handleNotificationClick(n)}
                          className={`w-full px-3.5 py-2.5 text-left flex items-start gap-2.5 transition-colors cursor-pointer ${
                            n.is_read
                              ? 'bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
                              : 'bg-[var(--brand-tint)]/45 hover:bg-[var(--brand-tint)]/70'
                          }`}
                        >
                          <span
                            className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                              n.is_read ? 'bg-transparent border border-[var(--border-strong)]' : 'bg-[var(--brand-primary)]'
                            }`}
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <span
                                className={`text-[12px] leading-snug ${
                                  n.is_read ? 'font-medium text-[var(--text-primary)]' : 'font-semibold text-[var(--text-primary)]'
                                }`}
                              >
                                {n.title}
                              </span>
                              <span className="text-[10px] text-[var(--text-muted)] tabular-nums shrink-0">
                                {formatRelativeTime(n.created_at)}
                              </span>
                            </div>
                            <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 mb-0 line-clamp-2">
                              {n.message}
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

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
