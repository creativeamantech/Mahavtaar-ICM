import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import { ToastProvider } from './components/ui/Toast';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { AuditLogPage } from './pages/AuditLogPage';
import { AllocationPage } from './pages/AllocationPage';
import { CasesPage } from './pages/CasesPage';
import { ClientsPage } from './pages/ClientsPage';
import { DesignSystemPage } from './pages/DesignSystemPage';
import { EmployeeHomePage } from './pages/EmployeeHomePage';
import { EmployeeProfilePage } from './pages/EmployeeProfilePage';
import { EmployeesPage } from './pages/EmployeesPage';
import { ImportsPage } from './pages/ImportsPage';
import { LoginPage } from './pages/LoginPage';
import { ManagementOverviewPage } from './pages/ManagementOverviewPage';
import { MyCasesPage } from './pages/MyCasesPage';
import { OwnershipLedgerPage } from './pages/OwnershipLedgerPage';
import { PaymentsPage } from './pages/PaymentsPage';
import { ReleasesPage } from './pages/ReleasesPage';
import { ReassignPaidCasesPage } from './pages/ReassignPaidCasesPage';
import { ReportsPage } from './pages/ReportsPage';
import { TelecallingPage } from './pages/TelecallingPage';
import { TransfersPage } from './pages/TransfersPage';

function AppRoutes() {
  const { loading, user, organization } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] flex items-center justify-center p-6">
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] px-6 py-4 text-[13px] text-[var(--text-muted)]">
          Loading Mahavtaar Intelligent Case Manager…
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

  return (
    <AppShell>
      <Routes>
        <Route path="/login" element={<Navigate to={isManagement ? '/' : '/employee'} replace />} />
        <Route
          path="/"
          element={isManagement ? <ManagementOverviewPage /> : <Navigate to="/employee" replace />}
        />
        <Route path="/employee" element={<EmployeeHomePage />} />
        <Route path="/my-cases" element={<MyCasesPage />} />
        <Route path="/profile" element={<EmployeeProfilePage />} />
        <Route path="/cases" element={<CasesPage />} />
        <Route path="/telecalling" element={<TelecallingPage />} />
        <Route
          path="/ownership-ledger"
          element={isManagement ? <OwnershipLedgerPage /> : <Navigate to="/employee" replace />}
        />
        <Route path="/allocation" element={<AllocationPage />} />
        <Route path="/releases" element={<ReleasesPage />} />
        <Route path="/transfers" element={<TransfersPage />} />
        <Route path="/payments" element={<PaymentsPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route
          path="/reassign-paid-cases"
          element={isManagement ? <ReassignPaidCasesPage /> : <Navigate to="/employee" replace />}
        />
        <Route path="/imports" element={<ImportsPage />} />
        <Route path="/clients" element={<ClientsPage />} />
        <Route path="/employees" element={<EmployeesPage />} />
        <Route path="/audit" element={<AuditLogPage />} />
        {isManagement && organization?.is_demo && (
          <Route path="/design-system" element={<DesignSystemPage />} />
        )}
        <Route path="*" element={<Navigate to={isManagement ? '/' : '/employee'} replace />} />
      </Routes>
    </AppShell>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <AppRoutes />
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
