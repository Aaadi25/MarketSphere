"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState } from "react";
import { api, session, type User } from "@/lib/api";
import { CartDrawer } from "./cart";
import { Assistant } from "./assistant";

type Auth = { user: User | null; ready: boolean; login: (email: string, password: string) => Promise<User>; logout: () => void };
const AuthCtx = createContext<Auth>(null as unknown as Auth);
export const useAuth = () => useContext(AuthCtx);
const ThemeCtx = createContext<{ dark: boolean; toggle: () => void }>({ dark: false, toggle: () => {} });
export const useTheme = () => useContext(ThemeCtx);
const UiCtx = createContext<{ cartOpen: boolean; setCartOpen: (b: boolean) => void }>({ cartOpen: false, setCartOpen: () => {} });
export const useUi = () => useContext(UiCtx);

export function Providers({ children }: { children: React.ReactNode }) {
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false } } }));
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [dark, setDark] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);

  useEffect(() => {
    setUser(session.get()?.user ?? null);
    setReady(true);
    const d = localStorage.getItem("ms_theme") === "dark";
    setDark(d);
    document.documentElement.classList.toggle("dark", d);
  }, []);

  const auth: Auth = {
    user, ready,
    async login(email, password) {
      const s = await api("/auth/login", { method: "POST", json: { email, password } });
      session.set(s); setUser(s.user); qc.clear();
      return s.user;
    },
    logout() {
      const s = session.get();
      if (s?.refreshToken) api("/auth/logout", { method: "POST", json: { refreshToken: s.refreshToken } }).catch(() => {});
      session.set(null); setUser(null); qc.clear();
    },
  };
  const toggle = () => { const d = !dark; setDark(d); localStorage.setItem("ms_theme", d ? "dark" : "light"); document.documentElement.classList.toggle("dark", d); };

  return (
    <QueryClientProvider client={qc}>
      <AuthCtx.Provider value={auth}>
        <ThemeCtx.Provider value={{ dark, toggle }}>
          <UiCtx.Provider value={{ cartOpen, setCartOpen }}>{children}<CartDrawer /><Assistant /></UiCtx.Provider>
        </ThemeCtx.Provider>
      </AuthCtx.Provider>
    </QueryClientProvider>
  );
}
