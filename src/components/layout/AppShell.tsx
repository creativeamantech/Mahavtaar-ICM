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
  Clock,
  Coffee,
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
  MoreHorizontal,
  PauseCircle,
  PhoneCall,
  PlayCircle,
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
import type { NotificationRecord, QueueCounts, WorkModeResponse, WorkStateCode } from '../../types/domain';
import { BrandSpectrumBar, MahavtaarLogo } from '../brand/MahavtaarLogo';
import { PageGuideButton } from '../ui/PageGuide';
import { CommandPalette } from './CommandPalette';
import { FloatingSummaryDock } from './FloatingSummaryDock';

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  badge?: number;
}

interface NavGroup {
  heading: 'Daily Work' | 'Money' | 'Admin';
  items: NavItem[];
}

const SIDEBAR_STORAGE_KEY = 'mahavtaar_sidebar_collapsed';
const IDLE_THRESHOLD_MS = 5 * 60 * 1000;

function formatCompactHMS(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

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

  // Work Mode (Working / Break / Idle)
  const [workMode, setWorkMode] = useState<WorkModeResponse | null>(null);
  const [workMenuOpen, setWorkMenuOpen] = useState(false);
  const [breakReason, setBreakReason] = useState('Tea / Short Break');
  const [workBusy, setWorkBusy] = useState(false);
  const workMenuRef = useRef<HTMLDivElement | null>(null);
  const lastActivityAtRef = useRef<number>(Date.now());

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

  const refreshWorkMode = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiRequest<WorkModeResponse>('/work-mode');
      setWorkMode(res.data);
    } catch {
      // Non-fatal
    }
  }, [user]);

  const setWorkState = useCallback(
    async (nextState: WorkStateCode, reason?: string, heartbeat = false) => {
      if (!user) return;
      if (!heartbeat) setWorkBusy(true);
      try {
        await apiRequest('/work-mode', {
          method: 'POST',
          body: { state: nextState, reason: reason?.trim() || undefined, heartbeat },
        });
        await refreshWorkMode();
        if (!heartbeat) {
          setWorkMenuOpen(false);
        }
      } catch {
        // Non-fatal
      } finally {
        if (!heartbeat) setWorkBusy(false);
      }
    },
    [user, refreshWorkMode]
  );

  useEffect(() => {
    refreshQueueCounts();
    refreshNotifications();
    refreshWorkMode();
  }, [refreshQueueCounts, refreshNotifications, refreshWorkMode, location.pathname]);

  useEffect(() => {
    const onUpdated = () => {
      refreshQueueCounts();
      refreshNotifications();
    };
    const onWorkRefresh = () => {
      lastActivityAtRef.current = Date.now();
      refreshWorkMode();
    };
    window.addEventListener('mahavtaar:queues-updated', onUpdated);
    window.addEventListener('mahavtaar:work-mode-refresh', onWorkRefresh);
    return () => {
      window.removeEventListener('mahavtaar:queues-updated', onUpdated);
      window.removeEventListener('mahavtaar:work-mode-refresh', onWorkRefresh);
    };
  }, [refreshQueueCounts, refreshNotifications, refreshWorkMode]);

  useEffect(() => {
    if (!user) return;
    const markActivity = () => {
      lastActivityAtRef.current = Date.now();
    };
    window.addEventListener('mousemove', markActivity, { passive: true });
    window.addEventListener('keydown', markActivity, { passive: true });
    window.addEventListener('mousedown', markActivity, { passive: true });
    window.addEventListener('touchstart', markActivity, { passive: true });
    return () => {
      window.removeEventListener('mousemove', markActivity);
      window.removeEventListener('keydown', markActivity);
      window.removeEventListener('mousedown', markActivity);
      window.removeEventListener('touchstart', markActivity);
    };
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        refreshNotifications();
      }
      const currentState = workMode?.state ?? 'WORKING';
      const inactiveMs = Date.now() - lastActivityAtRef.current;
      if (currentState === 'WORKING' && inactiveMs >= IDLE_THRESHOLD_MS) {
        void setWorkState('IDLE', 'Auto-Idle after 5 min inactivity');
      } else {
        void setWorkState(currentState, undefined, true);
      }
    }, 30000);
    return () => window.clearInterval(timer);
  }, [user, workMode?.state, refreshNotifications, setWorkState]);

  useEffect(() => {
    if (!notifOpen && !workMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (notifContainerRef.current && !notifContainerRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
      if (workMenuRef.current && !workMenuRef.current.contains(e.target as Node)) {
        setWorkMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNotifOpen(false);
        setWorkMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [notifOpen, workMenuOpen]);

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

  const navGroups = useMemo<NavGroup[]>(() => {
    if (isManagement) {
      return [
        {
          heading: 'Daily Work',
          items: [
            { to: '/', label: 'Home & Overview', icon: <LayoutDashboard className="w-4 h-4 shrink-0" /> },
            { to: '/cases', label: 'All Cases', icon: <Briefcase className="w-4 h-4 shrink-0" /> },
            {
              to: '/telecalling',
              label: 'Calling & Team Live',
              icon: <PhoneCall className="w-4 h-4 shrink-0" />,
            },
            {
              to: '/releases',
              label: 'Releases & Pool',
              icon: <UploadCloud className="w-4 h-4 shrink-0" />,
              badge: queueCounts.pending_releases + queueCounts.ready_to_assign,
            },
            {
              to: '/allocation',
              label: 'Allocation',
              icon: <Shuffle className="w-4 h-4 shrink-0" />,
            },
            {
              to: '/transfers',
              label: 'Transfers',
              icon: <ArrowRightLeft className="w-4 h-4 shrink-0" />,
              badge: queueCounts.pending_transfers,
            },
          ],
        },
        {
          heading: 'Money',
          items: [
            {
              to: '/payments',
              label: 'Payments',
              icon: <IndianRupee className="w-4 h-4 shrink-0" />,
              badge: queueCounts.pending_payments + queueCounts.unattributed_payments,
            },
            {
              to: '/reassign-paid-cases',
              label: 'Reassign Paid',
              icon: <UserCheck className="w-4 h-4 shrink-0" />,
              badge: queueCounts.reassigned_paid_cases,
            },
            {
              to: '/imports',
              label: 'Upload Sheets',
              icon: <Upload className="w-4 h-4 shrink-0" />,
            },
            {
              to: '/reports',
              label: 'Reports',
              icon: <FileBarChart2 className="w-4 h-4 shrink-0" />,
            },
          ],
        },
        {
          heading: 'Admin',
          items: [
            {
              to: '/ownership-ledger',
              label: 'Ownership History',
              icon: <History className="w-4 h-4 shrink-0" />,
            },
            { to: '/clients', label: 'Clients & Rules', icon: <Building2 className="w-4 h-4 shrink-0" /> },
            { to: '/employees', label: 'Team & Limits', icon: <Users className="w-4 h-4 shrink-0" /> },
            { to: '/audit', label: 'Audit Trail', icon: <FileClock className="w-4 h-4 shrink-0" /> },
          ],
        },
      ];
    }

    return [
      {
        heading: 'Daily Work',
        items: [
          { to: '/employee', label: 'My Home', icon: <Home className="w-4 h-4 shrink-0" /> },
          { to: '/my-cases', label: 'My Cases', icon: <Briefcase className="w-4 h-4 shrink-0" /> },
          {
            to: '/telecalling',
            label: 'Calling Desk',
            icon: <PhoneCall className="w-4 h-4 shrink-0" />,
          },
          {
            to: '/releases',
            label: 'Releases',
            icon: <UploadCloud className="w-4 h-4 shrink-0" />,
            badge: queueCounts.pending_releases,
          },
          {
            to: '/transfers',
            label: 'Transfers',
            icon: <ArrowRightLeft className="w-4 h-4 shrink-0" />,
            badge: queueCounts.pending_transfers,
          },
        ],
      },
      {
        heading: 'Money',
        items: [
          {
            to: '/payments',
            label: 'My Collections',
            icon: <IndianRupee className="w-4 h-4 shrink-0" />,
          },
        ],
      },
      {
        heading: 'Admin',
        items: [
          {
            to: '/clients',
            label: 'My Clients',
            icon: <Building2 className="w-4 h-4 shrink-0" />,
          },
          { to: '/profile', label: 'Profile', icon: <User className="w-4 h-4 shrink-0" /> },
        ],
      },
    ];
  }, [isManagement, queueCounts]);

  const mobileTabs = useMemo<NavItem[]>(() => {
    if (isManagement) {
      return [
        { to: '/', label: 'Home', icon: <LayoutDashboard className="w-4 h-4 shrink-0" /> },
        { to: '/cases', label: 'Cases', icon: <Briefcase className="w-4 h-4 shrink-0" /> },
        { to: '/allocation', label: 'Allocate', icon: <Shuffle className="w-4 h-4 shrink-0" /> },
        {
          to: '/payments',
          label: 'Money',
          icon: <IndianRupee className="w-4 h-4 shrink-0" />,
          badge: queueCounts.pending_payments + queueCounts.unattributed_payments,
        },
      ];
    }

    return [
      { to: '/employee', label: 'Home', icon: <Home className="w-4 h-4 shrink-0" /> },
      { to: '/my-cases', label: 'Cases', icon: <Briefcase className="w-4 h-4 shrink-0" /> },
      { to: '/telecalling', label: 'Calling', icon: <PhoneCall className="w-4 h-4 shrink-0" /> },
      { to: '/payments', label: 'Money', icon: <IndianRupee className="w-4 h-4 shrink-0" /> },
    ];
  }, [isManagement, queueCounts.pending_payments, queueCounts.unattributed_payments]);

  const breadcrumbTitle = useMemo(() => {
    const path = location.pathname;
    if (path === '/') return 'Overview';
    if (path.startsWith('/cases')) return 'Cases';
    if (path.startsWith('/telecalling')) return 'Telecalling';
    if (path.startsWith('/ownership-ledger')) return 'Ownership Ledger';
    if (path.startsWith('/allocation')) {
      const sp = new URLSearchParams(location.search);
      const v = (sp.get('view') ?? '').toLowerCase();
      if (v === 'ledger') return 'Date-Wise Ledger';
      if (v === 'history') return 'Allocation History';
      return 'Allocation';
    }
    if (path.startsWith('/releases')) {
      if (isManagement) {
        const sp = new URLSearchParams(location.search);
        const tab = (sp.get('tab') ?? '').toLowerCase();
        if (tab === 'ready') return 'Ready to Assign';
        if (tab === 'paid') return 'Paid Hub';
        if (tab === 'hold') return 'Hold Hub';
        if (tab === 'shuffle') return 'Shuffle History';
        return 'Releases & Pool';
      }
      return 'Release Requests';
    }
    if (path.startsWith('/transfers')) return 'Transfers';
    if (path.startsWith('/payments')) return isManagement ? 'Payments' : 'Collection';
    if (path.startsWith('/reports')) return 'Collection Reports';
    if (path.startsWith('/reassign-paid-cases')) return 'Reassign Paid';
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

  const isNavActive = (to: string) => {
    if (to === '/') return location.pathname === '/';
    if (to === '/releases?tab=ready') {
      return location.pathname === '/releases' && location.search.includes('tab=ready');
    }
    if (to === '/releases') {
      return location.pathname === '/releases' && !location.search.includes('tab=ready');
    }
    if (to === '/allocation?view=ledger') {
      return location.pathname === '/allocation' && location.search.includes('view=ledger');
    }
    if (to === '/allocation') {
      return location.pathname === '/allocation' && !location.search.includes('view=ledger');
    }
    return location.pathname.startsWith(to);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[var(--sidebar-bg)] border-r border-[var(--sidebar-border)] text-[var(--sidebar-text)]">
      {/* Brand mark: Authoritative untouched multicolour Mahavtaar emblem inside white tile */}
      <div className="h-[54px] lg:h-[60px] px-3.5 flex items-center justify-between gap-2 border-b border-[var(--sidebar-border)] shrink-0">
        <Link
          to={isManagement ? '/' : '/employee'}
          className="focus-ring flex items-center min-w-0 no-underline text-[var(--text-primary)]"
        >
          <MahavtaarLogo
            size="md"
            compact={collapsed}
            title="MAHAVTAAR"
            subtitle="Intelligent Case Manager"
            titleClassName="text-[var(--text-primary)] text-[14px]"
            subtitleClassName="text-[var(--sidebar-muted)] text-[9.5px]"
          />
        </Link>

        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="hidden lg:inline-flex focus-ring p-1.5 rounded-[8px] text-[var(--sidebar-muted)] hover:bg-[var(--sidebar-hover-bg)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
        >
          {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
        </button>

        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden focus-ring min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-[8px] text-[var(--sidebar-muted)] hover:bg-[var(--sidebar-hover-bg)] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <BrandSpectrumBar heightClass="h-[2px]" />

      {/* Grouped Navigation: Daily Work, Money, Admin */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3.5 flex flex-col gap-5" aria-label="Main navigation">
        {navGroups.map((group) => (
          <div key={group.heading} className="flex flex-col gap-1">
            {!collapsed && (
              <div className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--sidebar-muted)]">
                {group.heading}
              </div>
            )}
            {group.items.map((item) => {
              const isActive = isNavActive(item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  aria-current={isActive ? 'page' : undefined}
                  title={collapsed ? item.label : undefined}
                  className={`focus-ring flex items-center justify-between gap-2 px-2.5 min-h-[44px] lg:min-h-[38px] rounded-[8px] text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors no-underline ${
                    isActive
                      ? 'bg-[var(--sidebar-active-bg)] text-[var(--sidebar-active-text)] font-semibold'
                      : 'text-[var(--sidebar-text)] hover:bg-[var(--sidebar-hover-bg)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    {item.icon}
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </span>
                  {!collapsed && typeof item.badge === 'number' && item.badge > 0 && (
                    <span
                      style={{
                        backgroundColor: isActive ? 'var(--brand-solid)' : 'var(--sidebar-badge-bg)',
                        color: isActive ? 'var(--brand-on-solid)' : 'var(--sidebar-badge-text)',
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
      <div className="p-2.5 border-t border-[var(--sidebar-border)] shrink-0">
        {!collapsed && organization?.name && (
          <div className="px-2 pb-1.5 text-[10.5px] font-medium text-[var(--sidebar-muted)] truncate">
            Workspace · {organization.name}
          </div>
        )}
        <div className="flex items-center gap-2.5 p-1.5 rounded-[8px]">
          <span
            style={{ backgroundColor: 'var(--brand-tint)', color: 'var(--brand-primary)' }}
            className="w-8 h-8 rounded-[8px] inline-flex items-center justify-center text-[12px] font-semibold shrink-0"
          >
            {getInitials(user?.full_name ?? 'User')}
          </span>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                {user?.full_name}
              </div>
              <div className="text-[11px] text-[var(--sidebar-muted)] truncate">
                {user?.role === 'MANAGEMENT' ? 'Management' : 'Employee'} · {user?.employee_code}
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={logout}
            title="Sign out"
            aria-label="Sign out"
            className="focus-ring min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-[8px] text-[var(--sidebar-muted)] hover:text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)] cursor-pointer shrink-0"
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
          collapsed ? 'w-[72px]' : 'w-[248px]'
        }`}
      >
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer Sidebar (triggered via Menu or Bottom "More" tab) */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[272px] max-w-[85vw] h-full">{sidebarContent}</aside>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar (52px mobile / 56px desktop sticky) */}
        <header className="sticky top-0 z-30 h-[52px] lg:h-14 bg-[var(--bg-surface)] border-b border-[var(--border-default)] px-3 sm:px-5 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden focus-ring min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-[8px] border border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>

            <span className="sm:hidden text-[14px] font-semibold text-[var(--text-primary)] truncate">
              {breadcrumbTitle}
            </span>

            <nav aria-label="Breadcrumb" className="hidden sm:flex items-center gap-1.5 text-[13px] min-w-0">
              <span className="text-[var(--text-muted)] truncate">{organization?.code}</span>
              <span className="text-[var(--text-muted)]" aria-hidden="true">/</span>
              <span className="font-semibold text-[var(--text-primary)] truncate">
                {breadcrumbTitle}
              </span>
            </nav>
          </div>

          {/* Global Search Trigger */}
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            aria-label="Search cases, clients, and employees"
            className="focus-ring flex-1 max-w-[380px] min-h-[44px] lg:min-h-[36px] px-2.5 sm:px-3 rounded-[8px] bg-[var(--bg-canvas)] border border-[var(--border-default)] hover:border-[var(--border-strong)] flex items-center justify-between gap-2 text-[13px] text-[var(--text-muted)] cursor-pointer min-w-0"
          >
            <span className="flex items-center gap-2 min-w-0 truncate">
              <Search className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate hidden sm:inline">Search Agreement ID, customer, mobile…</span>
              <span className="truncate sm:hidden">Search…</span>
            </span>
            <kbd className="hidden md:inline-block text-[11px] px-1.5 py-0.5 rounded-[4px] bg-[var(--bg-surface)] border border-[var(--border-default)] text-[var(--text-muted)] shrink-0">
              Ctrl K
            </kbd>
          </button>

          {/* Right Utilities */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <select
              aria-label="Active client scope"
              value={selectedClientId}
              onChange={(e) => {
                const v = e.target.value;
                setSelectedClientId(v === 'ALL' ? 'ALL' : Number(v));
              }}
              className="hidden md:block focus-ring min-h-[36px] max-w-[190px] px-2.5 py-1 text-[13px] rounded-[8px] bg-[var(--bg-surface)] border border-[var(--border-default)] text-[var(--text-primary)]"
            >
              <option value="ALL">All clients ({authorizedClients.length})</option>
              {authorizedClients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            {organization?.is_demo && (
              <span
                title="Synthetic Demo Organization data."
                style={{
                  color: 'var(--status-warn-fg)',
                  backgroundColor: 'var(--status-warn-bg)',
                }}
                className="hidden sm:inline-flex px-2 py-1 rounded-[4px] text-[11px] font-semibold whitespace-nowrap shrink-0"
              >
                DEMO
              </span>
            )}

            <PageGuideButton pathname={location.pathname} role={user?.role} />

            {/* Working / Break / Idle Mode Control */}
            {workMode && (
              <div ref={workMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setWorkMenuOpen((o) => !o)}
                  aria-expanded={workMenuOpen}
                  title="Switch between Working and Break modes (5-min inactivity triggers Auto-Idle)"
                  className={`focus-ring min-h-[36px] px-2.5 py-1 inline-flex items-center gap-1.5 rounded-[8px] border text-[12px] font-medium cursor-pointer transition-colors ${
                    workMode.state === 'WORKING'
                      ? 'border-[var(--status-ok-fg)]/35 bg-[var(--status-ok-bg)]/45 text-[var(--status-ok-fg)]'
                      : workMode.state === 'ON_BREAK'
                        ? 'border-[var(--status-warn-fg)]/45 bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]'
                        : 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                  }`}
                >
                  {workMode.state === 'WORKING' ? (
                    <PlayCircle className="w-3.5 h-3.5 shrink-0" />
                  ) : workMode.state === 'ON_BREAK' ? (
                    <Coffee className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <PauseCircle className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="hidden sm:inline">
                    {workMode.state === 'WORKING'
                      ? `Working · ${formatCompactHMS(workMode.today.working_seconds)}`
                      : workMode.state === 'ON_BREAK'
                        ? `On Break · ${formatCompactHMS(workMode.today.break_seconds)}`
                        : `Idle · ${formatCompactHMS(workMode.today.idle_seconds)}`}
                  </span>
                </button>

                {workMenuOpen && (
                  <div
                    role="dialog"
                    aria-label="Work Mode & Break Controls"
                    style={{ boxShadow: 'var(--shadow-overlay)' }}
                    className="absolute right-0 mt-1.5 w-[310px] max-w-[calc(100vw-24px)] z-50 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-surface)] p-3.5 flex flex-col gap-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[12.5px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                        Today&apos;s Activity &amp; Break Tracker
                      </span>
                      <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
                        {workMode.state}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5 text-center text-[11px]">
                      <div className="p-2 rounded bg-[var(--status-ok-bg)]/40 text-[var(--status-ok-fg)]">
                        <div className="opacity-80">Working</div>
                        <div className="font-bold tabular-nums">{formatCompactHMS(workMode.today.working_seconds)}</div>
                      </div>
                      <div className="p-2 rounded bg-[var(--status-warn-bg)]/50 text-[var(--status-warn-fg)]">
                        <div className="opacity-80">Break</div>
                        <div className="font-bold tabular-nums">{formatCompactHMS(workMode.today.break_seconds)}</div>
                      </div>
                      <div className="p-2 rounded bg-[var(--bg-canvas)] text-[var(--text-secondary)] border border-[var(--border-default)]">
                        <div className="opacity-80">Idle</div>
                        <div className="font-bold tabular-nums">{formatCompactHMS(workMode.today.idle_seconds)}</div>
                      </div>
                    </div>

                    <div className="text-[11px] text-[var(--text-muted)] flex justify-between px-0.5">
                      <span>Calls Revealed: <strong className="text-[var(--text-primary)]">{workMode.today.calls_revealed_today}</strong></span>
                      <span>Feedbacks: <strong className="text-[var(--text-primary)]">{workMode.today.feedback_submitted_today}</strong></span>
                    </div>

                    {workMode.state === 'WORKING' ? (
                      <div className="flex flex-col gap-2 pt-2 border-t border-[var(--border-default)]">
                        <label htmlFor="work-break-reason" className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                          Start Scheduled Break (pauses call gap timer)
                        </label>
                        <div className="flex flex-wrap gap-1">
                          {['Tea / Water', 'Lunch Break', 'Team Briefing', 'Personal'].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setBreakReason(preset)}
                              className={`px-2 py-0.5 rounded text-[11px] border cursor-pointer ${
                                breakReason === preset
                                  ? 'border-[var(--brand-primary)] bg-[var(--brand-tint)] text-[var(--brand-primary)] font-medium'
                                  : 'border-[var(--border-default)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                              }`}
                            >
                              {preset}
                            </button>
                          ))}
                        </div>
                        <input
                          id="work-break-reason"
                          value={breakReason}
                          onChange={(e) => setBreakReason(e.target.value)}
                          placeholder="Break reason…"
                          className="focus-ring w-full px-2.5 py-1.5 text-[12px] rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)]"
                        />
                        <button
                          type="button"
                          disabled={workBusy}
                          onClick={() => void setWorkState('ON_BREAK', breakReason)}
                          className="focus-ring w-full py-1.5 px-3 rounded-[6px] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] text-[12px] font-semibold cursor-pointer"
                        >
                          {workBusy ? 'Updating…' : 'Switch to On Break'}
                        </button>
                      </div>
                    ) : (
                      <div className="pt-2 border-t border-[var(--border-default)] flex flex-col gap-2">
                        <div className="text-[11.5px] text-[var(--text-secondary)]">
                          Current reason: <strong>{workMode.current_session?.reason ?? 'Paused'}</strong>
                        </div>
                        <button
                          type="button"
                          disabled={workBusy}
                          onClick={() => void setWorkState('WORKING', 'Resumed work')}
                          className="focus-ring w-full py-1.5 px-3 rounded-[6px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-[12px] font-semibold cursor-pointer"
                        >
                          {workBusy ? 'Resuming…' : 'Resume Working Mode'}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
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
                className="relative focus-ring min-h-[44px] min-w-[44px] lg:min-h-[36px] lg:min-w-[36px] px-2 inline-flex items-center justify-center rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                <Bell className="w-4 h-4 shrink-0" aria-hidden="true" />
                {unreadCount > 0 && (
                  <span
                    style={{ backgroundColor: '#B91C1C', color: '#FFFFFF' }}
                    className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-[4px] text-[10px] font-bold inline-flex items-center justify-center tabular-nums"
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
                            className={`mt-1.5 w-2 h-2 rounded-[2px] shrink-0 ${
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
              className="focus-ring min-h-[44px] min-w-[44px] lg:min-h-[36px] lg:min-w-[36px] px-2 inline-flex items-center justify-center gap-1.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer text-[12px]"
            >
              <ThemeIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="hidden xl:inline capitalize">{preference}</span>
            </button>

            <div className="hidden xl:flex items-center gap-2 pl-2 ml-0.5 border-l border-[var(--border-default)]">
              <span
                style={{ backgroundColor: 'var(--brand-tint)', color: 'var(--brand-primary)' }}
                className="w-7 h-7 rounded-full inline-flex items-center justify-center text-[11px] font-semibold shrink-0"
              >
                {getInitials(user?.full_name ?? 'User')}
              </span>
              <div className="min-w-0 leading-tight">
                <div className="text-[12px] font-semibold text-[var(--text-primary)] truncate max-w-[130px]">
                  {user?.full_name}
                </div>
                <div className="text-[10px] text-[var(--text-muted)] truncate">
                  {user?.role === 'MANAGEMENT' ? 'Management' : 'Employee'}
                </div>
              </div>
            </div>
          </div>
        </header>

        {/* Demo Organization Notice Strip (compact on mobile so sticky chrome stays <= 15%) */}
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
              <strong>Demo Organization:</strong> Synthetic portfolio data for testing.
            </span>
            <span className="hidden sm:inline opacity-85">Time zone: Asia/Kolkata (IST)</span>
          </div>
        )}

        {/* Active Break / Auto-Idle Pause Strip */}
        {workMode && workMode.state !== 'WORKING' && (
          <div
            style={{
              backgroundColor: workMode.state === 'ON_BREAK' ? 'var(--status-warn-bg)' : 'var(--bg-subtle)',
              color: workMode.state === 'ON_BREAK' ? 'var(--status-warn-fg)' : 'var(--text-primary)',
              borderColor: 'var(--border-default)',
            }}
            className="px-4 sm:px-6 py-2 border-b text-[12.5px] flex flex-wrap items-center justify-between gap-2"
          >
            <span className="flex items-center gap-2">
              {workMode.state === 'ON_BREAK' ? (
                <Coffee className="w-4 h-4 shrink-0" />
              ) : (
                <PauseCircle className="w-4 h-4 shrink-0" />
              )}
              <span>
                <strong>{workMode.state === 'ON_BREAK' ? 'You are On Break' : 'Idle Mode (No Activity)'}</strong>
                {workMode.current_session?.reason ? ` — ${workMode.current_session.reason}` : ''}.
                Break/Idle time is excluded from inter-call gap timing.
              </span>
            </span>
            <button
              type="button"
              disabled={workBusy}
              onClick={() => void setWorkState('WORKING', 'Resumed work')}
              className="focus-ring px-3 py-1 rounded-[6px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-[12px] font-semibold cursor-pointer"
            >
              {workBusy ? 'Resuming…' : 'Resume Working'}
            </button>
          </div>
        )}

        {/* Viewport (bottom padding keeps 360px mobile bottom bar clear) */}
        <main className="flex-1 p-4 sm:p-6 pb-20 lg:pb-6 max-w-full overflow-x-hidden">
          {children}
        </main>
      </div>

      {/* Unified Mobile Bottom Navigation Bar (< lg): 4 Role Tabs + More Drawer Trigger */}
      <nav
        aria-label="Mobile quick navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-[56px] bg-[var(--bg-surface)] border-t border-[var(--border-default)] grid grid-cols-5"
      >
        {mobileTabs.map((tab) => {
          const active = isNavActive(tab.to);
          return (
            <Link
              key={tab.to}
              to={tab.to}
              aria-current={active ? 'page' : undefined}
              className={`focus-ring relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium no-underline ${
                active ? 'text-[var(--brand-primary)]' : 'text-[var(--text-muted)]'
              }`}
            >
              <span className="relative">
                {tab.icon}
                {typeof tab.badge === 'number' && tab.badge > 0 && (
                  <span
                    style={{ backgroundColor: '#B91C1C', color: '#FFFFFF' }}
                    className="absolute -top-1.5 -right-3 min-w-[15px] h-[15px] px-1 rounded-[4px] text-[9px] font-bold inline-flex items-center justify-center tabular-nums"
                  >
                    {tab.badge > 99 ? '99+' : tab.badge}
                  </span>
                )}
              </span>
              <span className="truncate max-w-[64px]">{tab.label}</span>
            </Link>
          );
        })}

        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          aria-label="Open more navigation links"
          className="focus-ring min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer bg-transparent border-0"
        >
          <MoreHorizontal className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>More</span>
        </button>
      </nav>

      <FloatingSummaryDock />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
