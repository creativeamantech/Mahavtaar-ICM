import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { BrandSpectrumBar, MahavtaarLogo } from './components/brand/MahavtaarLogo';
import { AppShell } from './components/layout/AppShell';
import { LoadingState } from './components/ui/LoadingState';
import { ToastProvider } from './components/ui/Toast';
import { AuthProvider, useAuth } from './context/AuthContext';
import { SummaryDockProvider } from './context/SummaryDockContext';
import { ThemeProvider } from './context/ThemeContext';
import { LoginPage } from './pages/LoginPage';

const AllocationPage = lazy(() =>
  import('./pages/AllocationPage').then((m) => ({ default: m.AllocationPage }))
);
const AuditLogPage = lazy(() =>
  import('./pages/AuditLogPage').then((m) => ({ default: m.AuditLogPage }))
);
const CasesPage = lazy(() =>
  import('./pages/CasesPage').then((m) => ({ default: m.CasesPage }))
);
const ClientsPage = lazy(() =>
  import('./pages/ClientsPage').then((m) => ({ default: m.ClientsPage }))
);
const DesignSystemPage = lazy(() =>
  import('./pages/DesignSystemPage').then((m) => ({ default: m.DesignSystemPage }))
);
const EmployeeHomePage = lazy(() =>
  import('./pages/EmployeeHomePage').then((m) => ({ default: m.EmployeeHomePage }))
);
const EmployeeProfilePage = lazy(() =>
  import('./pages/EmployeeProfilePage').then((m) => ({ default: m.EmployeeProfilePage }))
);
const EmployeesPage = lazy(() =>
  import('./pages/EmployeesPage').then((m) => ({ default: m.EmployeesPage }))
);
const ImportsPage = lazy(() =>
  import('./pages/ImportsPage').then((m) => ({ default: m.ImportsPage }))
);
const ManagementOverviewPage = lazy(() =>
  import('./pages/ManagementOverviewPage').then((m) => ({ default: m.ManagementOverviewPage }))
);
const MyCasesPage = lazy(() =>
  import('./pages/MyCasesPage').then((m) => ({ default: m.MyCasesPage }))
);
const OwnershipLedgerPage = lazy(() =>
  import('./pages/OwnershipLedgerPage').then((m) => ({ default: m.OwnershipLedgerPage }))
);
const PaymentsPage = lazy(() =>
  import('./pages/PaymentsPage').then((m) => ({ default: m.PaymentsPage }))
);
const ReassignPaidCasesPage = lazy(() =>
  import('./pages/ReassignPaidCasesPage').then((m) => ({ default: m.ReassignPaidCasesPage }))
);
const ReleasesPage = lazy(() =>
  import('./pages/ReleasesPage').then((m) => ({ default: m.ReleasesPage }))
);
const ReportsPage = lazy(() =>
  import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage }))
);
const TelecallingPage = lazy(() =>
  import('./pages/TelecallingPage').then((m) => ({ default: m.TelecallingPage }))
);
const TransfersPage = lazy(() =>
  import('./pages/TransfersPage').then((m) => ({ default: m.TransfersPage }))
);

function RequireRole({
  allowed,
  currentRole,
  fallback,
  children,
}: {
  allowed: Array<'MANAGEMENT' | 'EMPLOYEE'>;
  currentRole: 'MANAGEMENT' | 'EMPLOYEE';
  fallback: string;
  children: React.ReactElement;
}) {
  if (!allowed.includes(currentRole)) {
    return <Navigate to={fallback} replace />;
  }
  return children;
}

function AppRoutes() {
  const { loading, user } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-[440px] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[12px] overflow-hidden shadow-[var(--shadow-card)]">
          <BrandSpectrumBar heightClass="h-[3px]" />
          <div className="p-6 flex flex-col items-center text-center gap-4">
            <MahavtaarLogo size="xl" showText={false} />
            <div>
              <div className="text-[16px] font-bold tracking-[0.04em] text-[var(--text-primary)]">
                MAHAVTAAR
              </div>
              <div className="text-[11px] font-medium tracking-[0.08em] uppercase text-[var(--text-muted)] mt-0.5">
                Intelligent Case Manager
              </div>
            </div>
            <div className="w-full pt-2">
              <LoadingState variant="page" label="Loading Mahavtaar Intelligent Case Manager" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  const isManagement = user.role === 'MANAGEMENT';
  const homePath = isManagement ? '/' : '/employee';

  return (
    <AppShell>
      <Suspense fallback={<LoadingState variant="page" label="Loading screen" />}>
        <Routes>
          <Route path="/login" element={<Navigate to={homePath} replace />} />
          <Route
            path="/"
            element={
              <RequireRole allowed={['MANAGEMENT']} currentRole={user.role} fallback="/employee">
                <ManagementOverviewPage />
              </RequireRole>
            }
          />
          <Route path="/employee" element={<EmployeeHomePage />} />
          <Route path="/my-cases" element={<MyCasesPage />} />
          <Route path="/profile" element={<EmployeeProfilePage />} />
          <Route
            path="/cases"
            element={
              <RequireRole allowed={['MANAGEMENT']} currentRole={user.role} fallback="/my-cases">
                <CasesPage />
              </RequireRole>
            }
          />
          <Route path="/telecalling" element={<TelecallingPage />} />
          <Route
            path="/ownership-ledger"
            element={
              <RequireRole allowed={['MANAGEMENT']} currentRole={user.role} fallback="/employee">
                <OwnershipLedgerPage />
              </RequireRole>
            }
          />
          <Route
            path="/allocation"
            element={
              <RequireRole allowed={['MANAGEMENT']} currentRole={user.role} fallback="/employee">
                <AllocationPage />
              </RequireRole>
            }
          />
          <Route path="/releases" element={<ReleasesPage />} />
          <Route path="/transfers" element={<TransfersPage />} />
          <Route path="/payments" element={<PaymentsPage />} />
          <Route
            path="/reports"
            element={
              <RequireRole allowed={['MANAGEMENT']} currentRole={user.role} fallback="/employee">
                <ReportsPage />
              </RequireRole>
            }
          />
          <Route
            path="/reassign-paid-cases"
            element={
              <RequireRole allowed={['MANAGEMENT']} currentRole={user.role} fallback="/employee">
                <ReassignPaidCasesPage />
              </RequireRole>
            }
          />
          <Route
            path="/imports"
            element={
              <RequireRole allowed={['MANAGEMENT']} currentRole={user.role} fallback="/employee">
                <ImportsPage />
              </RequireRole>
            }
          />
          <Route path="/clients" element={<ClientsPage />} />
          <Route
            path="/employees"
            element={
              <RequireRole allowed={['MANAGEMENT']} currentRole={user.role} fallback="/employee">
                <EmployeesPage />
              </RequireRole>
            }
          />
          <Route
            path="/audit"
            element={
              <RequireRole allowed={['MANAGEMENT']} currentRole={user.role} fallback="/employee">
                <AuditLogPage />
              </RequireRole>
            }
          />
          <Route
            path="/design-system"
            element={
              import.meta.env.DEV && isManagement ? (
                <DesignSystemPage />
              ) : (
                <Navigate to={homePath} replace />
              )
            }
          />
          <Route path="*" element={<Navigate to={homePath} replace />} />
        </Routes>
      </Suspense>
    </AppShell>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <SummaryDockProvider>
            <BrowserRouter>
              <AppRoutes />
            </BrowserRouter>
          </SummaryDockProvider>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
