import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Building2, KeyRound, Monitor, Moon, ShieldCheck, Sun, UserCheck } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { TextInput } from '../components/ui/FormFields';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { ApiRequestError, apiRequest } from '../lib/api';
import type { AuthSessionData } from '../types/domain';

interface SetupStatus {
  needs_first_admin: boolean;
  demo_available: boolean;
}

export function LoginPage() {
  const navigate = useNavigate();
  const { applyLoginSession } = useAuth();
  const { preference, setThemePreference } = useTheme();
  const { pushToast } = useToast();

  const [setupStatus, setSetupStatus] = useState<SetupStatus | null>(null);
  const [mode, setMode] = useState<'login' | 'setup'>('login');

  // Login form
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginErrors, setLoginErrors] = useState<Record<string, string>>({});
  const [formBannerError, setFormBannerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [demoLoadingRole, setDemoLoadingRole] = useState<'MANAGEMENT' | 'EMPLOYEE' | null>(null);

  // First-admin setup form
  const [orgName, setOrgName] = useState('');
  const [orgCode, setOrgCode] = useState('');
  const [fullName, setFullName] = useState('');
  const [setupEmail, setSetupEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupErrors, setSetupErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    apiRequest<SetupStatus>('/auth/setup-status')
      .then((res) => setSetupStatus(res.data))
      .catch(() => setSetupStatus({ needs_first_admin: false, demo_available: true }));
  }, []);

  const redirectForRole = (role: 'MANAGEMENT' | 'EMPLOYEE') => {
    navigate(role === 'MANAGEMENT' ? '/' : '/employee', { replace: true });
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setLoginErrors({});
    setFormBannerError(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<AuthSessionData>('/auth/login', {
        method: 'POST',
        body: { email: email.trim(), password },
      });
      applyLoginSession(res.data);
      pushToast({ kind: 'success', title: `Signed in as ${res.data.user.full_name}` });
      redirectForRole(res.data.user.role);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        if (err.fields) setLoginErrors(err.fields);
        setFormBannerError(`${err.message} (Ref: ${err.requestId})`);
      } else {
        setFormBannerError('Unable to reach the server. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetupAdmin = async (e: FormEvent) => {
    e.preventDefault();
    setSetupErrors({});
    setFormBannerError(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<AuthSessionData>('/auth/setup-admin', {
        method: 'POST',
        body: {
          organization_name: orgName.trim(),
          organization_code: orgCode.trim().toUpperCase(),
          full_name: fullName.trim(),
          email: setupEmail.trim(),
          mobile_number: mobile.trim(),
          password: setupPassword,
        },
      });
      applyLoginSession(res.data);
      pushToast({
        kind: 'success',
        title: 'Organization initialized',
        message: `${res.data.organization.name} is ready.`,
      });
      redirectForRole(res.data.user.role);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        if (err.fields) setSetupErrors(err.fields);
        setFormBannerError(`${err.message} (Ref: ${err.requestId})`);
      } else {
        setFormBannerError('Unable to initialize organization.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoLogin = async (role: 'MANAGEMENT' | 'EMPLOYEE') => {
    setFormBannerError(null);
    setDemoLoadingRole(role);
    try {
      const res = await apiRequest<AuthSessionData>('/auth/demo-login', {
        method: 'POST',
        body: { role },
      });
      applyLoginSession(res.data);
      pushToast({
        kind: 'info',
        title: `Entered Demo Workspace (${role === 'MANAGEMENT' ? 'Management' : 'Employee'})`,
        message: 'Showing synthetic demo organization data.',
      });
      redirectForRole(res.data.user.role);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setFormBannerError(`${err.message} (Ref: ${err.requestId})`);
      } else {
        setFormBannerError('Demo workspace could not be loaded.');
      }
    } finally {
      setDemoLoadingRole(null);
    }
  };

  const ThemeIcon = preference === 'light' ? Sun : preference === 'dark' ? Moon : Monitor;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col">
      {/* Top minimal bar */}
      <header className="px-4 sm:px-8 py-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <span
            style={{ backgroundColor: 'var(--brand-primary)', color: 'var(--brand-on-primary)' }}
            className="w-9 h-9 rounded-[8px] inline-flex items-center justify-center font-semibold text-[16px] relative"
          >
            M
            <span
              style={{ backgroundColor: 'var(--brand-accent)' }}
              className="w-2 h-2 rounded-full absolute -top-0.5 -right-0.5"
              aria-hidden="true"
            />
          </span>
          <div>
            <div className="text-[15px] font-semibold leading-tight">Mahavtaar</div>
            <div className="text-[12px] text-[var(--text-muted)]">Intelligent Case Manager</div>
          </div>
        </div>

        <button
          type="button"
          onClick={() =>
            setThemePreference(
              preference === 'light' ? 'dark' : preference === 'dark' ? 'system' : 'light'
            )
          }
          className="focus-ring min-h-[36px] px-3 inline-flex items-center gap-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
        >
          <ThemeIcon className="w-4 h-4" aria-hidden="true" />
          <span className="capitalize">{preference}</span>
        </button>
      </header>

      {/* Main Auth Grid */}
      <main className="flex-1 flex items-center justify-center px-4 py-6">
        <div className="w-full max-w-[920px] grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Left: Auth Card */}
          <section className="lg:col-span-7 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[12px] p-6 sm:p-8 flex flex-col justify-between">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
                <div>
                  <h1 className="text-[22px] font-semibold text-[var(--text-primary)] m-0">
                    {mode === 'login' ? 'Sign in to your workspace' : 'First-time organization setup'}
                  </h1>
                  <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
                    {mode === 'login'
                      ? 'Role-scoped access for Management and Field Executives.'
                      : 'Create your production organization and initial Management account.'}
                  </p>
                </div>
              </div>

              {setupStatus?.needs_first_admin && (
                <div className="flex items-center gap-1 p-1 bg-[var(--bg-subtle)] rounded-[8px] mb-5 w-fit">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setFormBannerError(null);
                    }}
                    className={`focus-ring px-3 py-1.5 text-[13px] font-medium rounded-[6px] cursor-pointer transition-colors ${
                      mode === 'login'
                        ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Sign in
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('setup');
                      setFormBannerError(null);
                    }}
                    className={`focus-ring px-3 py-1.5 text-[13px] font-medium rounded-[6px] cursor-pointer transition-colors ${
                      mode === 'setup'
                        ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Claim First Admin
                  </button>
                </div>
              )}

              {formBannerError && (
                <div
                  role="alert"
                  style={{
                    backgroundColor: 'var(--status-danger-bg)',
                    color: 'var(--status-danger-fg)',
                  }}
                  className="mb-4 px-3.5 py-2.5 rounded-[6px] text-[13px]"
                >
                  {formBannerError}
                </div>
              )}

              {mode === 'login' ? (
                <form onSubmit={handleLogin} className="flex flex-col gap-4" noValidate>
                  <TextInput
                    id="login-email"
                    label="Work Email"
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="name@company.in"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    error={loginErrors.email}
                  />
                  <TextInput
                    id="login-password"
                    label="Password"
                    type="password"
                    required
                    autoComplete="current-password"
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    error={loginErrors.password}
                  />
                  <div className="pt-1">
                    <Button
                      type="submit"
                      variant="primary"
                      loading={submitting}
                      iconLeft={<KeyRound className="w-4 h-4" />}
                      className="w-full"
                    >
                      Sign in
                    </Button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleSetupAdmin} className="flex flex-col gap-3.5" noValidate>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <TextInput
                      id="setup-org-name"
                      label="Organization Name"
                      required
                      placeholder="Mahavtaar Enterprises"
                      value={orgName}
                      onChange={(e) => setOrgName(e.target.value)}
                      error={setupErrors.organization_name}
                    />
                    <TextInput
                      id="setup-org-code"
                      label="Organization Code"
                      required
                      placeholder="MAHAVTAAR_PROD"
                      value={orgCode}
                      onChange={(e) => setOrgCode(e.target.value.toUpperCase())}
                      error={setupErrors.organization_code}
                    />
                  </div>
                  <TextInput
                    id="setup-full-name"
                    label="Management Admin Name"
                    required
                    placeholder="Full name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    error={setupErrors.full_name}
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <TextInput
                      id="setup-email"
                      label="Admin Email"
                      type="email"
                      required
                      placeholder="admin@mahavtaar.in"
                      value={setupEmail}
                      onChange={(e) => setSetupEmail(e.target.value)}
                      error={setupErrors.email}
                    />
                    <TextInput
                      id="setup-mobile"
                      label="10-Digit Mobile"
                      type="tel"
                      required
                      placeholder="9893000000"
                      value={mobile}
                      onChange={(e) => setMobile(e.target.value)}
                      error={setupErrors.mobile_number}
                    />
                  </div>
                  <TextInput
                    id="setup-password"
                    label="Password (min 8 chars)"
                    type="password"
                    required
                    value={setupPassword}
                    onChange={(e) => setSetupPassword(e.target.value)}
                    error={setupErrors.password}
                  />
                  <div className="pt-1">
                    <Button
                      type="submit"
                      variant="primary"
                      loading={submitting}
                      iconLeft={<Building2 className="w-4 h-4" />}
                      className="w-full"
                    >
                      Create Organization &amp; Sign In
                    </Button>
                  </div>
                </form>
              )}
            </div>

            <div className="mt-6 pt-4 border-t border-[var(--border-default)] text-[12px] text-[var(--text-muted)]">
              Protected by role-based access control, immutable audit logs, and UTC-stamped session
              validation.
            </div>
          </section>

          {/* Right: Demo Workspace & Architecture Summary */}
          <aside className="lg:col-span-5 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[12px] p-6 flex flex-col justify-between gap-6">
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-[16px] font-semibold text-[var(--text-primary)] m-0">
                  Demo Environment
                </h2>
                <span
                  style={{
                    color: 'var(--status-warn-fg)',
                    backgroundColor: 'var(--status-warn-bg)',
                  }}
                  className="px-2 py-0.5 rounded-[6px] text-[11px] font-semibold"
                >
                  ISOLATED DEMO
                </span>
              </div>
              <p className="text-[13px] text-[var(--text-muted)] m-0 mb-4">
                Evaluate Phase 1 Foundation using synthetic demo data across 3 demo clients and 6
                demo users. Demo records never mix with production organizations.
              </p>

              {setupStatus?.demo_available !== false && (
                <div className="flex flex-col gap-2.5">
                  <Button
                    variant="secondary"
                    loading={demoLoadingRole === 'MANAGEMENT'}
                    disabled={demoLoadingRole !== null}
                    onClick={() => handleDemoLogin('MANAGEMENT')}
                    iconLeft={<ShieldCheck className="w-4 h-4 text-[var(--brand-primary)]" />}
                    className="w-full justify-start"
                  >
                    Enter Demo as Management
                  </Button>
                  <Button
                    variant="secondary"
                    loading={demoLoadingRole === 'EMPLOYEE'}
                    disabled={demoLoadingRole !== null}
                    onClick={() => handleDemoLogin('EMPLOYEE')}
                    iconLeft={<UserCheck className="w-4 h-4 text-[var(--status-info-fg)]" />}
                    className="w-full justify-start"
                  >
                    Enter Demo as Employee
                  </Button>
                </div>
              )}
            </div>

            <div className="bg-[var(--bg-canvas)] border border-[var(--border-default)] rounded-[8px] p-4 flex flex-col gap-2 text-[12px] text-[var(--text-secondary)]">
              <div className="font-semibold text-[var(--text-primary)]">
                Phase 1 Foundation Guarantees
              </div>
              <div>· Strictly two roles: Management and Employee</div>
              <div>· Decimal money columns and UTC storage / IST display</div>
              <div>· Immutable ownership interval constraints in MySQL</div>
              <div>· Client-scoped authorization on every API endpoint</div>
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
