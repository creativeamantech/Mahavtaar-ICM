import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { apiRequest, clearAuthTokens, setAuthTokens } from '../lib/api';
import type { AuthSessionData, ClientSummary, Organization, UserRecord } from '../types/domain';
import { useTheme } from './ThemeContext';

interface AuthContextValue {
  loading: boolean;
  session: AuthSessionData | null;
  user: UserRecord | null;
  organization: Organization | null;
  authorizedClients: ClientSummary[];
  selectedClientId: number | 'ALL';
  setSelectedClientId: (id: number | 'ALL') => void;
  refreshSession: () => Promise<void>;
  applyLoginSession: (data: AuthSessionData) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<AuthSessionData | null>(null);
  const [selectedClientId, setSelectedClientId] = useState<number | 'ALL'>('ALL');
  const { setThemePreference } = useTheme();

  const refreshSession = useCallback(async () => {
    try {
      const res = await apiRequest<AuthSessionData>('/auth/me');
      setAuthTokens(res.data.access_token ?? null, res.data.csrf_token);
      setSession(res.data);
      if (res.data.user.theme_preference) {
        setThemePreference(res.data.user.theme_preference);
      }
    } catch {
      clearAuthTokens();
      setSession(null);
    } finally {
      setLoading(false);
    }
  }, [setThemePreference]);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  const applyLoginSession = useCallback(
    (data: AuthSessionData) => {
      setAuthTokens(data.access_token ?? null, data.csrf_token);
      setSession(data);
      setSelectedClientId('ALL');
      if (data.user.theme_preference) {
        setThemePreference(data.user.theme_preference);
      }
    },
    [setThemePreference]
  );

  const logout = useCallback(async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST', body: {} });
    } catch {
      // Clear local session state regardless of network result
    } finally {
      clearAuthTokens();
      setSession(null);
      setSelectedClientId('ALL');
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        loading,
        session,
        user: session?.user ?? null,
        organization: session?.organization ?? null,
        authorizedClients: session?.authorized_clients ?? [],
        selectedClientId,
        setSelectedClientId,
        refreshSession,
        applyLoginSession,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
