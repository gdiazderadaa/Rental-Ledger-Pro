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

export function AuthProvider({ children }: { children: ReactNode }) {
  const [credentials, setCredentials] = useState<{ username: string; password: string } | null>(null);
  const [showLogin, setShowLogin] = useState(() => {
    const stored = localStorage.getItem(CREDENTIALS_KEY);
    return !stored;
  });
  const queryClient = useQueryClient();

  useEffect(() => {
    const stored = localStorage.getItem(CREDENTIALS_KEY);
    if (stored) {
      try {
        const creds = JSON.parse(stored);
        setCredentials(creds);
        setAuthCredentials(creds);
        setShowLogin(false);
      } catch (e) {
        console.error("Error parsing stored credentials", e);
        localStorage.removeItem(CREDENTIALS_KEY);
        setShowLogin(true);
      }
    } else {
      setShowLogin(true);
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
