import { useState, useEffect } from "react";
import { useYearSummary } from "@/hooks/use-app-api";
import { Card, CardContent, CardHeader, CardTitle, Select } from "@/components/ui";
import { formatCurrency } from "@/lib/utils";
import { ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from "recharts";
import { Layout } from "@/components/layout/Layout";
import { TrendingUp, Euro, Receipt, PiggyBank, Sparkles, Zap } from "lucide-react";
import { cn } from "@/lib/utils";
import { authFetch } from "@/lib/auth-fetch";

const API_BASE = ((import.meta.env as Record<string, string>).VITE_API_BASE_URL ?? "").replace(/\/$/, "");

interface ExpensesConfig {
  id: number;
  effectiveFrom: string;
  monthlyAmount: number;
}

interface OneOffExpense {
  id: number;
  date: string;
  amount: number;
  concept: string;
  notes?: string | null;
  year: number;
  month: number;
}

export default function Summary() {
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [expensesConfig, setExpensesConfig] = useState<ExpensesConfig[]>([]);
  const [oneOffExpenses, setOneOffExpenses] = useState<OneOffExpense[]>([]);
  const [mode, setMode] = useState<"ytd" | "full">("ytd");
  const isCurrentYear = year === currentYear;
  const useYtd = isCurrentYear && mode === "ytd";
  const { data: summary, isLoading, error } = useYearSummary(year, useYtd);

  useEffect(() => {
    authFetch(`${API_BASE}/api/settings/expenses`)
      .then((r) => r.json())
      .then((d) => setExpensesConfig(Array.isArray(d) ? d : []))
      .catch(() => setExpensesConfig([]));
  }, []);

  useEffect(() => {
    authFetch(`${API_BASE}/api/expenses/one-off?year=${year}`)
      .then((r) => r.json())
      .then((d) => setOneOffExpenses(Array.isArray(d) ? d : []))
      .catch(() => setOneOffExpenses([]));
  }, [year]);

  const calculatePeriodExpenses = () => {
    if (!expensesConfig.length) return 0;

    const today = new Date();
    const startOfYear = new Date(year, 0, 1);
    const endOfYear = new Date(year, 11, 31);
    const endDate = useYtd ? today : endOfYear;

    let totalExpenses = 0;

    // Sort by date
    const sorted = [...expensesConfig].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));

    for (let i = 0; i < sorted.length; i++) {
      const current = sorted[i];
      const next = sorted[i + 1];
      const periodStart = new Date(current.effectiveFrom);
      const periodEnd = next ? new Date(next.effectiveFrom) : endDate;

      // Calculate overlap with year/YTD range
      const actualStart = new Date(Math.max(periodStart.getTime(), startOfYear.getTime()));
      const actualEnd = new Date(Math.min(periodEnd.getTime(), endDate.getTime()));

      if (actualStart < actualEnd) {
        const monthsDiff = (actualEnd.getFullYear() - actualStart.getFullYear()) * 12 + 
                          (actualEnd.getMonth() - actualStart.getMonth()) + 1;
        totalExpenses += (monthsDiff * current.monthlyAmount);
      }
    }

    return totalExpenses;
  };

  const getExpenseForMonth = (monthNum: number) => {
    if (!expensesConfig.length) return 0;
    const targetDate = new Date(year, monthNum - 1, 1).toISOString().split("T")[0];
    const sorted = [...expensesConfig].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
    
    for (let i = sorted.length - 1; i >= 0; i--) {
      const config = sorted[i];
      if (config.effectiveFrom <= targetDate) {
        return config.monthlyAmount;
      }
    }
    
    return 0;
  };

  const averageMonthlyExpense = () => {
    const currentMonth = new Date().getMonth() + 1;
    const startMonth = useYtd ? 1 : currentMonth;
    const endMonth = useYtd ? currentMonth : 12;
    
    let total = 0;
    let count = 0;
    
    for (let m = startMonth; m <= endMonth; m++) {
      total += getExpenseForMonth(m);
      count++;
    }
    
    return count > 0 ? total / count : 0;
  };

  const getOneOffForMonth = (monthNum: number) => {
    const today = new Date().toISOString().split("T")[0];
    return (oneOffExpenses || [])
      .filter((e) => e.month === monthNum)
      .filter((e) => !useYtd || e.date <= today)
      .reduce((sum, e) => sum + e.amount, 0);
  };

  const calculateOneOffExpenses = () => {
    const today = new Date().toISOString().split("T")[0];
    return (oneOffExpenses || [])
      .filter((e) => !useYtd || e.date <= today)
      .reduce((sum, e) => sum + e.amount, 0);
  };

  const months = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

  const chartData = summary?.byMonth.map(m => ({
    name: months[m.month - 1],
    booking: m.byPlatform?.booking || 0,
    airbnb: m.byPlatform?.airbnb || 0,
    vrbo: m.byPlatform?.vrbo || 0,
    private: m.byPlatform?.private || 0,
    recurringExpenses: getExpenseForMonth(m.month),
    oneOffExpenses: getOneOffForMonth(m.month),
  })) || [];

  const totalRecurringExpenses = calculatePeriodExpenses();
  const totalOneOffExpenses = calculateOneOffExpenses();
  const totalGastos = totalRecurringExpenses + totalOneOffExpenses;
  const totalBeneficio = summary ? summary.totalNet - summary.totalCleaningCosts : 0;
  const totalBalance = totalBeneficio - totalGastos;

  return (
    <Layout>
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-4">
        <div>
          <h1 className="text-3xl font-display font-extrabold text-foreground">Resumen Financiero</h1>
          <p className="text-muted-foreground mt-1">
            {isCurrentYear && useYtd ? "Solo reservas ya finalizadas (hasta hoy)" : "Todas las reservas del año"}
          </p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          {/* YTD / Año completo toggle — only relevant for current year */}
          <div className={cn(
            "flex items-center rounded-lg border p-0.5 text-sm font-medium transition-opacity",
            !isCurrentYear && "opacity-40 pointer-events-none"
          )}>
            <button
              onClick={() => setMode("ytd")}
              className={cn(
                "px-3 py-1 rounded-md transition-all",
                mode === "ytd" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              )}
            >
              YTD
            </button>
            <button
              onClick={() => setMode("full")}
              className={cn(
                "px-3 py-1 rounded-md transition-all",
                mode === "full" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              )}
            >
              Año completo
            </button>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">Año:</span>
            <Select
              value={year.toString()}
              onChange={(e) => setYear(parseInt(e.target.value))}
              className="w-32 font-bold"
            >
              {[2023, 2024, 2025, 2026, 2027].map(y => (
                <option key={y} value={y}>{y}</option>
              ))}
            </Select>
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center h-64 text-muted-foreground animate-pulse">Cargando datos...</div>
      ) : error ? (
        <div className="p-6 bg-destructive/10 text-destructive rounded-xl border border-destructive/20">Error al cargar el resumen.</div>
      ) : summary ? (
        <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">

          {/* KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-4">
            <Card className="bg-gradient-to-br from-primary to-primary/90 text-primary-foreground shadow-lg shadow-primary/20 border-0">
              <CardContent className="p-5">
                <div className="flex justify-between items-start">
                  <div>
                    <p className="text-primary-foreground/70 font-medium text-xs uppercase tracking-wide">Ingreso Bruto</p>
                    <h3 className="text-2xl font-bold mt-1">{formatCurrency(summary.totalGross)}</h3>
                  </div>
                  <div className="p-2 bg-white/10 rounded-lg"><Euro size={20} /></div>
                </div>
              </CardContent>
            </Card>

            <Card className="hover:shadow-md transition-shadow">
              <CardContent className="p-5">
                <div className="flex justify-between items-start">
                  <div>
                    <p className="text-muted-foreground font-medium text-xs uppercase tracking-wide">IVA (24%)</p>
                    <h3 className="text-2xl font-bold text-destructive mt-1">-{formatCurrency(summary.totalPlatformFees)}</h3>
                  </div>
                  <div className="p-2 bg-red-50 text-destructive rounded-lg"><Receipt size={20} /></div>
                </div>
              </CardContent>
            </Card>

            <Card className="hover:shadow-md transition-shadow">
              <CardContent className="p-5">
                <div className="flex justify-between items-start">
                  <div>
                    <p className="text-muted-foreground font-medium text-xs uppercase tracking-wide">Ingreso Neto</p>
                    <h3 className="text-2xl font-bold mt-1">{formatCurrency(summary.totalNet)}</h3>
                  </div>
                  <div className="p-2 bg-blue-50 text-blue-600 rounded-lg"><TrendingUp size={20} /></div>
                </div>
              </CardContent>
            </Card>

            <Card className="hover:shadow-md transition-shadow">
              <CardContent className="p-5">
                <div className="flex justify-between items-start">
                  <div>
                    <p className="text-muted-foreground font-medium text-xs uppercase tracking-wide">Limpiezas</p>
                    <h3 className="text-2xl font-bold text-orange-600 mt-1">-{formatCurrency(summary.totalCleaningCosts)}</h3>
                  </div>
                  <div className="p-2 bg-orange-50 text-orange-600 rounded-lg"><Sparkles size={20} /></div>
                </div>
              </CardContent>
            </Card>

            <Card className="hover:shadow-md transition-shadow">
              <CardContent className="p-5">
                <div className="flex justify-between items-start">
                  <div>
                    <p className="text-muted-foreground font-medium text-xs uppercase tracking-wide">Gastos Recurrentes</p>
                    <h3 className="text-2xl font-bold text-amber-600 mt-1">-{formatCurrency(totalRecurringExpenses)}</h3>
                  </div>
                  <div className="p-2 bg-amber-50 text-amber-600 rounded-lg"><Zap size={20} /></div>
                </div>
              </CardContent>
            </Card>

            <Card className="hover:shadow-md transition-shadow">
              <CardContent className="p-5">
                <div className="flex justify-between items-start">
                  <div>
                    <p className="text-muted-foreground font-medium text-xs uppercase tracking-wide">Gastos Puntuales</p>
                    <h3 className="text-2xl font-bold text-fuchsia-600 mt-1">-{formatCurrency(totalOneOffExpenses)}</h3>
                  </div>
                  <div className="p-2 bg-fuchsia-50 text-fuchsia-600 rounded-lg"><Receipt size={20} /></div>
                </div>
              </CardContent>
            </Card>

            <Card className="bg-gradient-to-br from-emerald-500 to-emerald-600 text-white shadow-lg shadow-emerald-500/20 border-0">
              <CardContent className="p-5">
                <div className="flex justify-between items-start">
                  <div>
                    <p className="text-white/70 font-medium text-xs uppercase tracking-wide">Balance Neto</p>
                    <h3 className="text-2xl font-bold mt-1">{formatCurrency(totalBalance)}</h3>
                  </div>
                  <div className="p-2 bg-white/20 rounded-lg"><PiggyBank size={20} /></div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Formula strip */}
          <div className="flex flex-wrap items-center gap-2 text-sm px-1">
            <span className="font-semibold text-muted-foreground">Cálculo:</span>
            <span className="px-3 py-1 bg-primary/10 text-primary rounded-full font-medium">Bruto {formatCurrency(summary.totalGross)}</span>
            <span className="text-muted-foreground">−</span>
            <span className="px-3 py-1 bg-destructive/10 text-destructive rounded-full font-medium">IVA {formatCurrency(summary.totalPlatformFees)}</span>
            <span className="text-muted-foreground">=</span>
            <span className="px-3 py-1 bg-blue-50 text-blue-700 rounded-full font-medium">Neto {formatCurrency(summary.totalNet)}</span>
            <span className="text-muted-foreground">−</span>
            <span className="px-3 py-1 bg-orange-50 text-orange-700 rounded-full font-medium">Limpieza {formatCurrency(summary.totalCleaningCosts)}</span>
            <span className="text-muted-foreground">−</span>
            <span className="px-3 py-1 bg-amber-50 text-amber-700 rounded-full font-medium">G. Recurrentes {formatCurrency(totalRecurringExpenses)}</span>
            <span className="text-muted-foreground">−</span>
            <span className="px-3 py-1 bg-fuchsia-50 text-fuchsia-700 rounded-full font-medium">G. Puntuales {formatCurrency(totalOneOffExpenses)}</span>
            <span className="text-muted-foreground">=</span>
            <span className="px-3 py-1 bg-emerald-50 text-emerald-700 rounded-full font-bold">Balance {formatCurrency(totalBalance)}</span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            {/* Chart */}
            <Card className="lg:col-span-2 shadow-sm">
              <CardHeader>
                <CardTitle>Neto Mensual por Plataforma</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-[350px] w-full mt-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={chartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                      <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#64748B', fontSize: 12 }} dy={10} />
                      <YAxis axisLine={false} tickLine={false} tick={{ fill: '#64748B', fontSize: 12 }} tickFormatter={(val) => `€${val}`} />
                      <Tooltip
                        cursor={{ fill: '#F1F5F9' }}
                        contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)' }}
                        formatter={(value: number, name: string) => [
                          formatCurrency(value),
                          name === "booking"
                            ? "Booking"
                            : name === "airbnb"
                              ? "Airbnb"
                              : name === "private"
                                ? "Privado"
                                : name === "recurringExpenses"
                                  ? "Gastos Recurrentes"
                                  : "Gastos Puntuales"
                        ]}
                      />
                      <Legend
                        formatter={(value) =>
                          value === "booking"
                            ? "Booking"
                            : value === "airbnb"
                              ? "Airbnb"
                              : value === "private"
                                ? "Privado"
                                : value === "recurringExpenses"
                                  ? "Gastos Recurrentes"
                                  : "Gastos Puntuales"
                        }
                        wrapperStyle={{ fontSize: 12, paddingTop: 8 }}
                      />
                      <Bar dataKey="booking" stackId="net" fill="#0071c2" radius={[0, 0, 0, 0]} />
                      <Bar dataKey="airbnb" stackId="net" fill="#ff385c" radius={[0, 0, 0, 0]} />
                      <Bar dataKey="vrbo" stackId="net" fill="#ff7a00" radius={[0, 0, 0, 0]} />
                      <Bar dataKey="private" stackId="net" fill="#10b981" radius={[4, 4, 0, 0]} />
                      <Line type="monotone" dataKey="recurringExpenses" stroke="#f59e0b" strokeWidth={2} strokeDasharray="6 3" dot={false} isAnimationActive={false} />
                      <Line type="monotone" dataKey="oneOffExpenses" stroke="#d946ef" strokeWidth={2} strokeDasharray="3 3" dot={false} isAnimationActive={false} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            {/* Breakdown by platform */}
            <Card className="shadow-sm">
              <CardHeader>
                <CardTitle>Por Plataforma</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-5 mt-1">
                  {Object.entries(summary.byPlatform).map(([platform, stats]) => {
                    const colors: Record<string, string> = { booking: "text-booking", airbnb: "text-airbnb", vrbo: "text-vrbo", private: "text-emerald-600", own: "text-purple-600" };
                    const bgs: Record<string, string> = { booking: "bg-booking/10", airbnb: "bg-airbnb/10", vrbo: "bg-vrbo/10", private: "bg-emerald-100", own: "bg-purple-100" };
                    const labels: Record<string, string> = { booking: "Booking", airbnb: "Airbnb", vrbo: "Vrbo", private: "Privado", own: "Visita Propia" };
                    const pct = summary.totalNet > 0 ? (stats.net / summary.totalNet * 100) : 0;
                    const totalCount = Object.values(summary.byPlatform).reduce((s, p) => s + p.count, 0);
                    const pctCount = totalCount > 0 ? (stats.count / totalCount * 100) : 0;
                    return (
                      <div key={platform} className="p-4 rounded-xl border bg-card hover:shadow-md transition-shadow">
                        <div className="flex justify-between items-center mb-3">
                          <span className={cn("px-3 py-1 rounded-lg text-sm font-bold uppercase tracking-wider", bgs[platform] || "bg-gray-100", colors[platform] || "text-gray-700")}>
                            {labels[platform] || platform.charAt(0).toUpperCase() + platform.slice(1)}
                          </span>
                          <span className="text-sm text-muted-foreground font-medium">
                            {stats.count} reservas
                            <span className="ml-1.5 text-xs font-normal opacity-70">({pctCount.toFixed(0)}%)</span>
                          </span>
                        </div>
                        <div className="space-y-1 text-sm">
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">Bruto:</span>
                            <span className="font-medium">{formatCurrency(stats.gross)}</span>
                          </div>
                          {stats.fees > 0 && (
                            <div className="flex justify-between text-destructive">
                              <span>IVA (24%):</span>
                              <span>-{formatCurrency(stats.fees)}</span>
                            </div>
                          )}
                          <div className="flex justify-between font-semibold border-t border-border/50 pt-1 mt-1">
                            <span>Neto:</span>
                            <span>{formatCurrency(stats.net)}</span>
                          </div>
                          {summary.totalNet > 0 && (
                            <div className="flex items-center gap-2 mt-2">
                              <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden">
                                <div className={cn("h-full rounded-full", platform === "booking" ? "bg-booking" : platform === "airbnb" ? "bg-airbnb" : platform === "vrbo" ? "bg-vrbo" : platform === "own" ? "bg-purple-500" : "bg-emerald-500")} style={{ width: `${pct}%` }} />
                              </div>
                              <span className="text-xs text-muted-foreground font-medium w-10 text-right">{pct.toFixed(1)}%</span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Cleanings summary */}
                <div className="mt-5 p-4 rounded-xl border bg-orange-50/50 dark:bg-orange-950/20">
                  <p className="text-xs font-semibold text-orange-700 uppercase tracking-wide mb-2">Limpiezas del año</p>
                  <div className="flex justify-between text-sm font-semibold">
                    <span className="text-orange-700">Total del año:</span>
                    <span className="text-orange-700">-{formatCurrency(summary.totalCleaningCosts)}</span>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      ) : null}
    </Layout>
  );
}
