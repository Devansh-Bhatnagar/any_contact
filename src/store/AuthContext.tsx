import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { AuthService, AuthUser } from '../services/authService';

interface AuthContextType {
  user: AuthUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  isGuest: boolean;
  loginWithGoogle: () => Promise<{ success: boolean; cancelled?: boolean; error?: string }>;
  logout: () => Promise<void>;
  skipAuth: () => void;
  updateProfile: (updates: Partial<AuthUser>) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isGuest, setIsGuest] = useState<boolean>(false);

  // Bootstrap auth state on app launch
  useEffect(() => {
    let mounted = true;
    const initializeAuth = async () => {
      try {
        const currentUser = await AuthService.getCurrentUser();
        if (mounted && currentUser) {
          setUser(currentUser);
        }
      } catch (err) {
        console.warn('Auth initialization error:', err);
      } finally {
        if (mounted) {
          setIsLoading(false);
        }
      }
    };

    initializeAuth();
    return () => {
      mounted = false;
    };
  }, []);

  const loginWithGoogle = useCallback(async () => {
    console.log('[GoogleAuth][AuthContext] Starting loginWithGoogle');
    try {
      const result = await AuthService.loginWithGoogle();
      if (result.cancelled) {
        console.log('[GoogleAuth][AuthContext] Flow cancelled by user');
        return { success: false, cancelled: true };
      }
      console.log('[GoogleAuth][AuthContext] Signed in user:', {
        id: result.user.id,
        email: result.user.email,
        role: result.user.role,
      });
      setUser(result.user);
      setIsGuest(false);
      return { success: true };
    } catch (err: any) {
      console.error('[GoogleAuth][AuthContext] loginWithGoogle error:', {
        code: err?.code,
        status: err?.status,
        message: err?.message,
        data: err?.data,
      });
      return {
        success: false,
        error: err?.message || 'Google Sign-In failed. Please try again.',
      };
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await AuthService.logout();
      setUser(null);
      setIsGuest(false);
    } catch (err) {
      console.warn('Logout error:', err);
      setUser(null);
      setIsGuest(false);
    }
  }, []);

  const skipAuth = useCallback(async () => {
    setIsGuest(true);
    const guestProfile = await AuthService.getGuestProfile();
    if (guestProfile) {
      setUser(guestProfile);
    }
  }, []);

  const updateProfile = useCallback(
    async (updates: Partial<AuthUser>) => {
      const updated = await AuthService.updateUserProfile(user, updates);
      setUser(updated);
    },
    [user]
  );

  const value = {
    user,
    isAuthenticated: !!user && user.role !== 'GUEST',
    isLoading,
    isGuest,
    loginWithGoogle,
    logout,
    skipAuth,
    updateProfile,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
