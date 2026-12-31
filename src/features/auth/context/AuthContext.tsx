import React, { createContext, useContext, useState, useEffect } from "react";
import { UserProfile } from "../../../types/user";
import {
  getStoredSession,
  setStoredSession,
  clearStoredSession,
  authenticate,
  AuthResult,
} from "../services/authService";

export type { UserProfile };

export interface AuthContextType {
  user: UserProfile | null;
  isAuthenticated: boolean;
  isAdmin: boolean;
  loading: boolean;
  login: (username: string, password: string) => Promise<AuthResult>;
  logout: () => void;
  refreshSessionUser: (updated?: UserProfile | null) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [user, setUser] = useState<UserProfile | null>(() => getStoredSession());
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const session = getStoredSession();
    if (session) {
      setUser(session);
    }
  }, []);

  async function login(username: string, password: string): Promise<AuthResult> {
    setLoading(true);
    try {
      const result = await authenticate(username, password);
      if (result.success && result.user) {
        setUser(result.user);
      }
      return result;
    } finally {
      setLoading(false);
    }
  }

  function logout() {
    clearStoredSession();
    setUser(null);
  }

  function refreshSessionUser(updated?: UserProfile | null) {
    const next = updated !== undefined ? updated : getStoredSession();
    if (updated) {
      setStoredSession(updated);
    }
    setUser(next);
  }

  const isAuthenticated = Boolean(user && user.role === "admin");
  const isAdmin = user?.role === "admin";

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated,
        isAdmin,
        loading,
        login,
        logout,
        refreshSessionUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
