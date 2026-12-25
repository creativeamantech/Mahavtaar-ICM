import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell,
  Briefcase,
  Building2,
  Check,
  IndianRupee,
  LogOut,
  Mail,
  MapPin,
  Monitor,
  Moon,
  Phone,
  Shield,
  Sun,
  UploadCloud,
  Wallet,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { apiRequest } from '../lib/api';
import { formatCount, formatINR, formatINRCompact, formatISTDateTime, getInitials } from '../lib/format';
import type { NotificationRecord, ThemePreference } from '../types/domain';

export function EmployeeProfilePage() {
  const navigate = useNavigate();
  const { user, organization, authorizedClients, logout } = useAuth();
  const { preference, setThemePreference } = useTheme();
  const { pushToast } = useToast();

  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loadingNotifications, setLoadingNotifications] = useState(true);

  const loadNotifications = useCallback(async () => {
    setLoadingNotifications(true);
    try {
      const res = await apiRequest<NotificationRecord[]>('/notifications');
      const items = Array.isArray(res.data) ? res.data : [];
      setNotifications(items);
      const metaUnread = (res.meta as { unread_count?: number } | undefined)?.unread_count;
      setUnreadCount(typeof metaUnread === 'number' ? metaUnread : items.filter((n) => !n.is_read).length);
    } catch {
      // Non-fatal
    } finally {
      setLoadingNotifications(false);
    }
  }, []);

  useEffect(() => {
    loadNotifications();
  }, [loadNotifications]);

  if (!user) return null;

  const handleThemeChange = async (next: ThemePreference) => {
    setThemePreference(next);
    try {
      await apiRequest('/auth/preferences', {
        method: 'PATCH',
        body: { theme_preference: next },
      });
      pushToast({ kind: 'info', title: `Theme set to ${next}` });
    } catch {
      // Non-blocking
    }
  };

  const handleMarkRead = async (n: NotificationRecord) => {
    try {
      await apiRequest(`/notifications/${n.id}/read`, { method: 'POST', body: {} });
      setNotifications((prev) =>
        prev.map((item) => (item.id === n.id ? { ...item, is_read: true } : item))
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch {
      // ignore
    }
  };

  return (
    <div className="flex flex-col gap-5 max-w-[960px] pb-16 md:pb-0">
      {/* Header Identity Card */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <span
            style={{ backgroundColor: 'var(--brand-tint)', color: 'var(--brand-primary)' }}
            className="w-14 h-14 rounded-full inline-flex items-center justify-center text-[18px] font-semibold shrink-0"
          >
            {getInitials(user.full_name)}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0 truncate">
                {user.full_name}
              </h1>
              <StatusBadge status={user.role} />
              <StatusBadge status={user.status} />
            </div>
            <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
              {organization?.name} · Employee Code{' '}
              <span className="font-mono font-medium text-[var(--text-primary)]">
                {user.employee_code}
              </span>
            </p>
          </div>
        </div>

        <Button
          variant="danger"
          size="sm"
          iconLeft={<LogOut className="w-4 h-4" aria-hidden="true" />}
          onClick={logout}
        >
          Sign Out
        </Button>
      </section>

      {/* Contact, Capacity & Quick Workflows */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
              Account &amp; Portfolio Capacity
            </h2>
          </div>

          <div className="divide-y divide-[var(--border-default)] text-[13px]">
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)] flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5" /> Email
              </span>
              <span className="font-medium text-[var(--text-primary)] truncate">{user.email}</span>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)] flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5" /> Mobile
              </span>
              <span className="font-medium tabular-nums text-[var(--text-primary)]">
                {user.mobile_number}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)] flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5" /> Base City
              </span>
              <span className="font-medium text-[var(--text-primary)]">
                {user.city ?? 'Multi-city scope'}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)] flex items-center gap-1.5">
                <Briefcase className="w-3.5 h-3.5" /> Active Cases / Cap
              </span>
              <span className="font-semibold tabular-nums text-[var(--text-primary)]">
                {formatCount(user.active_cases_count)} / {formatCount(user.max_active_cases)}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)] flex items-center gap-1.5">
                <Wallet className="w-3.5 h-3.5" /> Active POS / Cap
              </span>
              <span
                className="font-semibold tabular-nums text-[var(--text-primary)]"
                title={formatINR(user.active_pos)}
              >
                {formatINRCompact(user.active_pos)} / {formatINRCompact(user.max_active_pos)}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">Allocation Weight</span>
              <span className="font-medium tabular-nums text-[var(--text-primary)]">
                {user.allocation_weight}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">Last Sign-In (IST)</span>
              <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">
                {user.last_login_at ? formatISTDateTime(user.last_login_at) : 'Current session'}
              </span>
            </div>
          </div>
        </section>

        <div className="flex flex-col gap-4">
          {/* Quick Workflows */}
          <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex flex-col gap-3">
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
              Workflow Shortcuts
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Button
                variant="secondary"
                size="sm"
                iconLeft={<UploadCloud className="w-4 h-4" />}
                onClick={() => navigate('/releases')}
              >
                Release Requests
              </Button>
              <Button
                variant="secondary"
                size="sm"
                iconLeft={<IndianRupee className="w-4 h-4" />}
                onClick={() => navigate('/payments')}
              >
                My Collections
              </Button>
              <Button
                variant="secondary"
                size="sm"
                iconLeft={<Briefcase className="w-4 h-4" />}
                onClick={() => navigate('/my-cases')}
              >
                My Active Cases
              </Button>
              <Button
                variant="secondary"
                size="sm"
                iconLeft={<Building2 className="w-4 h-4" />}
                onClick={() => navigate('/clients')}
              >
                Authorized Clients
              </Button>
            </div>
          </section>

          {/* Theme Preference */}
          <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex flex-col gap-3">
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
              Display Theme
            </h2>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'light', label: 'Light', icon: <Sun className="w-4 h-4" /> },
                  { id: 'dark', label: 'Dark', icon: <Moon className="w-4 h-4" /> },
                  { id: 'system', label: 'System', icon: <Monitor className="w-4 h-4" /> },
                ] as const
              ).map((t) => {
                const active = preference === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleThemeChange(t.id)}
                    className={`focus-ring min-h-[38px] px-3 rounded-[6px] border text-[13px] font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                      active
                        ? 'border-[var(--brand-primary)] bg-[var(--brand-tint)] text-[var(--brand-primary)]'
                        : 'border-[var(--border-default)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    {t.icon}
                    {t.label}
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </div>

      {/* Authorized Clients */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
            Authorized Client Scope ({formatCount(authorizedClients.length)})
          </h2>
        </div>
        {authorizedClients.length === 0 ? (
          <p className="text-[13px] text-[var(--text-muted)] m-0">
            No clients assigned to your profile.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {authorizedClients.map((client) => (
              <div
                key={client.id}
                className="p-3 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                    {client.name}
                  </div>
                  <div className="text-[11px] font-mono text-[var(--text-muted)]">{client.code}</div>
                </div>
                <StatusBadge status={client.status ?? 'ACTIVE'} />
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Notifications Feed */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
              Notifications ({formatCount(unreadCount)} unread)
            </h2>
          </div>
          <Button variant="ghost" size="sm" onClick={loadNotifications} loading={loadingNotifications}>
            Refresh
          </Button>
        </div>

        {loadingNotifications ? (
          <div className="py-4 text-[13px] text-[var(--text-muted)]">Loading notifications…</div>
        ) : notifications.length === 0 ? (
          <div className="py-6 text-center text-[13px] text-[var(--text-muted)]">
            No notifications recorded yet.
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-default)]">
            {notifications.map((n) => (
              <div
                key={n.id}
                className={`py-3 flex flex-wrap items-start justify-between gap-3 ${
                  n.is_read ? 'opacity-75' : ''
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    {!n.is_read && (
                      <span
                        className="w-2 h-2 rounded-full bg-[var(--brand-primary)] shrink-0"
                        aria-label="Unread"
                      />
                    )}
                    <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                      {n.title}
                    </span>
                  </div>
                  <p className="text-[12px] text-[var(--text-secondary)] m-0 mt-1">{n.message}</p>
                  <div className="text-[11px] text-[var(--text-muted)] mt-1 tabular-nums">
                    {formatISTDateTime(n.created_at)} IST
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {n.route && (
                    <Button variant="secondary" size="sm" onClick={() => navigate(n.route!)}>
                      Open
                    </Button>
                  )}
                  {!n.is_read && (
                    <Button
                      variant="ghost"
                      size="sm"
                      iconLeft={<Check className="w-3.5 h-3.5" />}
                      onClick={() => handleMarkRead(n)}
                    >
                      Mark Read
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
