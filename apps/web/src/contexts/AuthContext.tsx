import { createContext, useContext, useState, useEffect, ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { setAuthCredentials, setOnAuthRequired } from "@workspace/api-client-react";

interface AuthContextType {
  isAuthenticated: boolean;
  credentials: { username: string; password: string } | null;
  login: (username: string, password: string) => void;
  logout: () => void;
  showLogin: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const CREDENTIALS_KEY = "auth_credentials";

function readStoredCredentials(): { username: string; password: string } | null {
  try {
    const stored = localStorage.getItem(CREDENTIALS_KEY);
    if (!stored) return null;
    const parsed = JSON.parse(stored);
    if (typeof parsed?.username !== "string" || typeof parsed?.password !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  // Hydrate synchronously so the app is already authenticated before child
  // components mount and fire their first API queries.
  const [credentials, setCredentials] = useState<{ username: string; password: string } | null>(readStoredCredentials);
  const [showLogin, setShowLogin] = useState(() => !readStoredCredentials());
  const queryClient = useQueryClient();

  useEffect(() => {
    const storedCredentials = readStoredCredentials();
    setCredentials(storedCredentials);
    setAuthCredentials(storedCredentials);
    setShowLogin(!storedCredentials);
    if (!storedCredentials && localStorage.getItem(CREDENTIALS_KEY)) {
      localStorage.removeItem(CREDENTIALS_KEY);
    }

    setOnAuthRequired(() => {
      setShowLogin(true);
    });
  }, []);

  const login = (username: string, password: string) => {
    const creds = { username, password };
    setCredentials(creds);
    setAuthCredentials(creds);
    localStorage.setItem(CREDENTIALS_KEY, JSON.stringify(creds));
    setShowLogin(false);
    queryClient.invalidateQueries();
  };

  const logout = () => {
    setCredentials(null);
    setAuthCredentials(null);
    localStorage.removeItem(CREDENTIALS_KEY);
    setShowLogin(true);
    queryClient.clear();
  };

  const value = {
    isAuthenticated: !!credentials,
    credentials,
    login,
    logout,
    showLogin,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
