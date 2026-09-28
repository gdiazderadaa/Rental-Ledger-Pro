import { createContext, useContext, useState, useEffect, ReactNode } from "react";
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

  useEffect(() => {
    console.log("AuthProvider: Initializing auth");

    const stored = localStorage.getItem(CREDENTIALS_KEY);
    if (stored) {
      try {
        const creds = JSON.parse(stored);
        console.log("AuthProvider: Found stored credentials");
        setCredentials(creds);
        setAuthCredentials(creds);
        setShowLogin(false);
      } catch (e) {
        console.error("Error parsing stored credentials", e);
        localStorage.removeItem(CREDENTIALS_KEY);
        console.log("AuthProvider: No valid credentials, showing login");
        setShowLogin(true);
      }
    } else {
      console.log("AuthProvider: No stored credentials, showing login");
      setShowLogin(true);
    }

    setOnAuthRequired(() => {
      console.log("AuthProvider: Auth required callback triggered");
      setShowLogin(true);
    });
  }, []);

  const login = (username: string, password: string) => {
    const creds = { username, password };
    setCredentials(creds);
    setAuthCredentials(creds);
    localStorage.setItem(CREDENTIALS_KEY, JSON.stringify(creds));
    setShowLogin(false);
  };

  const logout = () => {
    setCredentials(null);
    setAuthCredentials(null);
    localStorage.removeItem(CREDENTIALS_KEY);
    setShowLogin(true);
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
