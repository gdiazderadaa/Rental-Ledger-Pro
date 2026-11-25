import { Link, useLocation } from "wouter";
import { LayoutDashboard, CalendarDays, Sparkles, Wallet, Menu, X, Receipt, Settings as SettingsIcon, Mail } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

const navItems = [
  { href: "/", label: "Resumen Financiero", icon: LayoutDashboard },
  { href: "/reservations", label: "Reservas", icon: CalendarDays },
  { href: "/cleanings", label: "Limpiezas", icon: Sparkles },
  { href: "/forecast", label: "Previsión Saldo", icon: Wallet },
  { href: "/gastos", label: "Gastos", icon: Receipt },
  { href: "/imports", label: "Importaciones", icon: Mail },
  { href: "/settings", label: "Ajustes", icon: SettingsIcon },
];

export function Layout({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const uiVersion = ((import.meta.env as Record<string, string>).VITE_UI_VERSION ?? "v0.0.0 (dev)");
  const uiBuild = ((import.meta.env as Record<string, string>).VITE_UI_BUILD ?? uiVersion);

  return (
    <div className="min-h-screen bg-background flex w-full">
      {/* Sidebar Desktop */}
      <aside className="hidden md:flex w-72 flex-col bg-card border-r border-border/50 shadow-sm fixed inset-y-0 z-10">
        <div className="p-6">
          <h1 className="text-2xl font-display font-extrabold text-primary flex items-center gap-2">
            <span className="bg-primary text-primary-foreground p-2 rounded-xl">
              <LayoutDashboard size={20} />
            </span>
            San Ignacio 2
          </h1>
          <p className="text-sm text-muted-foreground mt-2 ml-1">Gestión de Alquiler</p>
          <div className="mt-3 inline-flex items-center rounded-full border border-border/70 bg-muted/40 px-2.5 py-1 text-[11px] font-medium text-muted-foreground" title={uiBuild}>
            UI {uiVersion}
          </div>
        </div>
        <nav className="flex-1 px-4 space-y-2 mt-4">
          {navItems.map((item) => {
            const isActive = location === item.href;
            return (
              <Link key={item.href} href={item.href} className={cn(
                "flex items-center gap-3 px-4 py-3 rounded-xl transition-all duration-200 font-medium group",
                isActive 
                  ? "bg-primary text-primary-foreground shadow-md shadow-primary/10" 
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              )}>
                <item.icon size={20} className={cn("transition-transform group-hover:scale-110", isActive ? "text-primary-foreground" : "text-muted-foreground")} />
                {item.label}
              </Link>
            );
          })}
        </nav>
      </aside>

      {/* Mobile Header */}
      <div className="md:hidden fixed top-0 left-0 right-0 h-16 bg-card border-b border-border/50 flex items-center justify-between px-4 z-20">
        <div>
          <h1 className="text-xl font-display font-bold text-primary">San Ignacio 2</h1>
          <p className="text-[10px] text-muted-foreground leading-none mt-0.5" title={uiBuild}>UI {uiVersion}</p>
        </div>
        <button onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)} className="p-2 text-foreground">
          {isMobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
        </button>
      </div>

      {/* Mobile Menu */}
      {isMobileMenuOpen && (
        <div className="md:hidden fixed inset-0 top-16 bg-background z-20 p-4 animate-in fade-in slide-in-from-top-4">
          <nav className="space-y-2">
            {navItems.map((item) => (
              <Link 
                key={item.href} 
                href={item.href}
                onClick={() => setIsMobileMenuOpen(false)}
                className={cn(
                  "flex items-center gap-3 px-4 py-4 rounded-xl text-lg font-medium",
                  location === item.href ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"
                )}
              >
                <item.icon size={24} />
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 md:ml-72 pt-16 md:pt-6 p-4 md:p-8 w-full max-w-[1600px] mx-auto overflow-x-hidden">
        {children}
      </main>
    </div>
  );
}
