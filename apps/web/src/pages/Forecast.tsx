import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useMutation } from "@tanstack/react-query";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Select } from "@/components/ui";
import { formatCurrency } from "@/lib/utils";
import { Layout } from "@/components/layout/Layout";
import { Wallet, ArrowRight, ShieldCheck, AlertTriangle, CalendarClock, TrendingDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { authFetch } from "@/lib/auth-fetch";

const API_BASE = ((import.meta.env as Record<string, string>).VITE_API_BASE_URL ?? "").replace(/\/$/, "");

// ── Previsión de un mes ────────────────────────────────────────────
const forecastSchema = z.object({
  currentBankBalance: z.coerce.number().min(0, "Debe ser mayor o igual a 0"),
  month: z.coerce.number().min(1).max(12),
  year: z.coerce.number(),
});

type ForecastForm = z.infer<typeof forecastSchema>;

interface ForecastResult {
  currentBankBalance: number;
  netIncomeThisMonth: number;
  pendingCleaningCosts: number;
  monthlyExpenses: number;
  projectedBalance: number;
  hasSufficientFunds: boolean;
  shortfall: number;
}

// ── Runway ─────────────────────────────────────────────────────────
const runwaySchema = z.object({
  currentBankBalance: z.coerce.number().min(0, "Debe ser mayor o igual a 0"),
});

type RunwayForm = z.infer<typeof runwaySchema>;

interface RunwayMonth {
  year: number;
  month: number;
  label: string;
  income: number;
  cleaningCosts: number;
  expenses: number;
  netChange: number;
  runningBalance: number;
  hasFunds: boolean;
  reservationCount: number;
}

interface RunwayResult {
  currentBankBalance: number;
  pendingBote: number;
  balanceAfterBote: number;
  monthlyExpenses: number;
  months: RunwayMonth[];
  sustainableMonths: number;
  runsOutAt: RunwayMonth | null;
}

interface ExpenseForecast {
  total: number;
  legacyForecast: number;
  recurringExpenses: number;
  registeredExpenses: number;
  cutoff: string | null;
  legacyModeActive: boolean;
}

async function fetchExpenseForecast(year: number, month: number): Promise<ExpenseForecast> {
  const res = await authFetch(`${API_BASE}/api/expense-forecast?year=${year}&month=${month}`);
  if (!res.ok) throw new Error("No se pudieron calcular los gastos del mes");
  return res.json();
}

async function fetchRunway(data: RunwayForm): Promise<RunwayResult> {
  const res = await authFetch(`${API_BASE}/api/runway-forecast`, {
    method: "POST",
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error("Error al calcular");
  return res.json();
}

async function fetchBalanceForecast(data: ForecastForm): Promise<ForecastResult> {
  const res = await authFetch(`${API_BASE}/api/balance-forecast`, {
    method: "POST",
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error("Error al calcular");
  return res.json();
}

// ── Componente ─────────────────────────────────────────────────────
export default function Forecast() {
  const [result, setResult] = useState<ForecastResult | null>(null);
  const [runway, setRunway] = useState<RunwayResult | null>(null);
  const [selectedMonthExpense, setSelectedMonthExpense] = useState<ExpenseForecast | null>(null);
  const [expenseForecastError, setExpenseForecastError] = useState("");

  const currentDate = new Date();

  const forecastForm = useForm<ForecastForm>({
    resolver: zodResolver(forecastSchema),
    defaultValues: {
      currentBankBalance: 0,
      month: currentDate.getMonth() + 1,
      year: currentDate.getFullYear(),
    },
  });

  const runwayForm = useForm<RunwayForm>({
    resolver: zodResolver(runwaySchema),
    defaultValues: { currentBankBalance: 0 },
  });

  const balanceMutation = useMutation({ mutationFn: fetchBalanceForecast });
  const runwayMutation = useMutation({ mutationFn: fetchRunway });

  const selectedYear = forecastForm.watch("year");
  const selectedMonth = forecastForm.watch("month");

  useEffect(() => {
    let active = true;
    setExpenseForecastError("");
    setSelectedMonthExpense(null);
    fetchExpenseForecast(selectedYear, selectedMonth)
      .then((forecast) => { if (active) setSelectedMonthExpense(forecast); })
      .catch((error: unknown) => {
        if (active) setExpenseForecastError(error instanceof Error ? error.message : "No se pudieron calcular los gastos");
      });
    return () => { active = false; };
  }, [selectedYear, selectedMonth]);

  const onForecastSubmit = (data: ForecastForm) => {
    balanceMutation.mutate(data, {
      onSuccess: setResult,
    });
  };

  const onRunwaySubmit = (data: RunwayForm) => {
    runwayMutation.mutate(data, { onSuccess: setRunway });
  };

  const months = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
  const sortedRunwayMonths = runway?.months ? [...runway.months].sort((a, b) => a.year - b.year || a.month - b.month) : [];

  return (
    <Layout>
      <div className="mb-8">
        <h1 className="text-3xl font-display font-extrabold text-foreground">Previsión de Saldo</h1>
        <p className="text-muted-foreground mt-1">Herramientas para estimar la situación financiera futura</p>
      </div>

      {/* ── Previsión de un mes concreto ── */}
      <h2 className="text-lg font-bold text-foreground mb-4 flex items-center gap-2">
        <Wallet size={20} className="text-primary" /> Previsión de un mes
      </h2>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 mb-12">
        <Card className="shadow-lg border-border/50 h-fit">
          <CardHeader className="bg-muted/30 border-b pb-4">
            <CardTitle className="flex items-center gap-2">
              <Wallet className="text-primary" /> Datos
            </CardTitle>
          </CardHeader>
          <CardContent className="p-6">
            <form onSubmit={forecastForm.handleSubmit(onForecastSubmit)} className="space-y-5">
              <div className="space-y-2">
                <Label className="text-base font-semibold">Saldo Bancario Actual (€)</Label>
                <div className="relative">
                  <span className="absolute left-3 top-3 text-muted-foreground font-medium">€</span>
                  <Input type="number" step="0.01" className="pl-8 h-14 text-lg font-bold" placeholder="0.00" {...forecastForm.register("currentBankBalance")} />
                </div>
                {forecastForm.formState.errors.currentBankBalance && <span className="text-sm text-destructive">{forecastForm.formState.errors.currentBankBalance.message}</span>}
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Mes Objetivo</Label>
                  <Select {...forecastForm.register("month")} className="h-12">
                    {months.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Año</Label>
                  <Select {...forecastForm.register("year")} className="h-12">
                    {[2024, 2025, 2026, 2027].map(y => <option key={y} value={y}>{y}</option>)}
                  </Select>
                </div>
              </div>
              <div className="p-3 bg-blue-50 dark:bg-blue-950/30 rounded-lg border border-blue-200 dark:border-blue-900">
                <p className="text-sm text-blue-900 dark:text-blue-300">
                  <span className="font-semibold">Gastos para {months[selectedMonth - 1]} {selectedYear}:</span> {selectedMonthExpense ? formatCurrency(selectedMonthExpense.total) : "Calculando..."}
                </p>
                {selectedMonthExpense?.legacyModeActive && <p className="mt-1 text-xs text-blue-800/70 dark:text-blue-400/70">Incluye la previsión mensual anterior. Los nuevos gastos se incorporarán después de finalizarla.</p>}
                {selectedMonthExpense?.cutoff && <p className="mt-1 text-xs text-blue-800/70 dark:text-blue-400/70">Desde {selectedMonthExpense.cutoff} se proyectan gastos recurrentes y gastos registrados, sin sumar la previsión anterior.</p>}
                {expenseForecastError && <p role="alert" className="mt-1 text-xs text-destructive">{expenseForecastError}</p>}
              </div>
              <Button type="submit" className="w-full h-14 text-lg gap-2 mt-2" disabled={balanceMutation.isPending}>
                Calcular Previsión <ArrowRight size={20} />
              </Button>
            </form>
          </CardContent>
        </Card>

        {result && (
          <div className="animate-in fade-in slide-in-from-right-8 duration-500">
            <Card className={cn("shadow-xl border-2 overflow-hidden", result.hasSufficientFunds ? "border-emerald-500/50" : "border-destructive/50")}>
              <div className={cn("p-6 text-white text-center", result.hasSufficientFunds ? "bg-gradient-to-b from-emerald-500 to-emerald-600" : "bg-gradient-to-b from-destructive to-red-600")}>
                <div className="mx-auto w-16 h-16 bg-white/20 rounded-full flex items-center justify-center mb-4 backdrop-blur-sm">
                  {result.hasSufficientFunds ? <ShieldCheck size={32} /> : <AlertTriangle size={32} />}
                </div>
                <h3 className="text-xl font-bold opacity-90">Saldo Proyectado Fin de Mes</h3>
                <div className="text-5xl font-extrabold mt-2 tracking-tight">{formatCurrency(result.projectedBalance)}</div>
                <p className="mt-4 font-medium text-lg">
                  {result.hasSufficientFunds ? "✓ Fondos suficientes" : `⚠️ Faltan ${formatCurrency(result.shortfall)}`}
                </p>
              </div>
              <CardContent className="p-0">
                <div className="divide-y divide-border/50 bg-background">
                  <div className="p-4 flex justify-between items-center hover:bg-muted/30 transition-colors">
                    <span className="text-muted-foreground font-medium">Saldo Inicial</span>
                    <span className="font-bold">{formatCurrency(result.currentBankBalance)}</span>
                  </div>
                  <div className="p-4 flex justify-between items-center hover:bg-muted/30 transition-colors">
                    <div>
                      <span className="text-muted-foreground font-medium">Ingresos Netos Pendientes</span>
                      <p className="text-xs text-muted-foreground">Solo reservas con checkout futuro</p>
                    </div>
                    <span className="font-bold text-primary">+{formatCurrency(result.netIncomeThisMonth)}</span>
                  </div>
                  <div className="p-4 flex justify-between items-center bg-orange-50/50 dark:bg-orange-950/20">
                    <div>
                      <span className="text-orange-700 dark:text-orange-400 font-medium">Bote Limpieza Pendiente</span>
                      <p className="text-xs text-orange-500/80">Acumulado año − retiradas</p>
                    </div>
                    <span className="font-bold text-orange-600 dark:text-orange-400">-{formatCurrency(result.pendingCleaningCosts)}</span>
                  </div>
                  {result.monthlyExpenses > 0 && (
                    <div className="p-4 flex justify-between items-center bg-red-50/50 dark:bg-red-950/20">
                      <span className="text-red-700 dark:text-red-400 font-medium">Gastos del Mes</span>
                      <span className="font-bold text-red-600 dark:text-red-400">-{formatCurrency(result.monthlyExpenses)}</span>
                    </div>
                  )}
                  <div className="p-4 flex justify-between items-center bg-muted/30 border-t-2 border-border">
                    <span className="font-bold text-foreground">Saldo Proyectado</span>
                    <span className={cn("font-extrabold text-lg", result.hasSufficientFunds ? "text-emerald-600" : "text-destructive")}>
                      {formatCurrency(result.projectedBalance)}
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        )}
      </div>

      {/* ── Runway: hasta cuándo llegan los fondos ── */}
      <div className="border-t border-border/50 pt-10">
        <h2 className="text-lg font-bold text-foreground mb-1 flex items-center gap-2">
          <CalendarClock size={20} className="text-primary" /> ¿Hasta cuándo llegan los fondos?
        </h2>
        <p className="text-muted-foreground text-sm mb-6">
          Calcula mes a mes cuánto dura el dinero, descontando limpiezas e ingresos futuros de reservas ya registradas.
        </p>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <Card className="shadow-lg border-border/50 h-fit">
            <CardHeader className="bg-muted/30 border-b pb-4">
              <CardTitle className="flex items-center gap-2">
                <TrendingDown className="text-primary" /> Parámetros
              </CardTitle>
            </CardHeader>
            <CardContent className="p-6">
              <form onSubmit={runwayForm.handleSubmit(onRunwaySubmit)} className="space-y-5">
                <div className="space-y-2">
                  <Label className="text-base font-semibold">Saldo Bancario Actual (€)</Label>
                  <div className="relative">
                    <span className="absolute left-3 top-3 text-muted-foreground font-medium">€</span>
                    <Input type="number" step="0.01" className="pl-8 h-14 text-lg font-bold" placeholder="0.00" {...runwayForm.register("currentBankBalance")} />
                  </div>
                  {runwayForm.formState.errors.currentBankBalance && <span className="text-sm text-destructive">{runwayForm.formState.errors.currentBankBalance.message}</span>}
                </div>
                <div className="p-3 bg-blue-50 dark:bg-blue-950/30 rounded-lg border border-blue-200 dark:border-blue-900">
                  <p className="text-sm text-blue-900 dark:text-blue-300">
                    <span className="font-semibold">Gastos mensuales:</span> {formatCurrency(runway?.monthlyExpenses ?? 0)}
                  </p>
                  <p className="text-xs text-blue-800/70 dark:text-blue-400/70 mt-1">Según los gastos recurrentes activos</p>
                </div>
                <Button type="submit" className="w-full h-14 text-lg gap-2 mt-2" disabled={runwayMutation.isPending}>
                  Ver proyección mes a mes <ArrowRight size={20} />
                </Button>
              </form>
            </CardContent>
          </Card>

          {runway && (
            <div className="animate-in fade-in slide-in-from-right-8 duration-500 space-y-4">
              {/* Resumen */}
              {(() => {
                const finalMonth = runway.months[runway.months.length - 1];
                const finalBalance = finalMonth?.runningBalance ?? 0;
                const finalOk = finalBalance >= 0;
                const negativeMonths = runway.months.filter(m => !m.hasFunds);
                return (
                  <Card className={cn("border-2 shadow-xl overflow-hidden", finalOk ? "border-emerald-500/50" : "border-destructive/50")}>
                    <div className={cn("p-5 text-white text-center", finalOk ? "bg-gradient-to-b from-emerald-500 to-emerald-600" : "bg-gradient-to-b from-destructive to-red-600")}>
                      <div className="mx-auto w-14 h-14 bg-white/20 rounded-full flex items-center justify-center mb-3 backdrop-blur-sm">
                        {finalOk ? <ShieldCheck size={28} /> : <AlertTriangle size={28} />}
                      </div>
                      <p className="text-sm font-medium opacity-80 mb-1">Saldo hasta agotar fondos ({finalMonth?.label})</p>
                      <div className="text-4xl font-extrabold">{formatCurrency(finalBalance)}</div>
                      {negativeMonths.length > 0 && (
                        <p className="text-sm mt-2 opacity-90 bg-black/20 rounded-lg px-3 py-1 inline-block">
                          ⚠️ {negativeMonths.length} {negativeMonths.length === 1 ? "mes en negativo" : "meses en negativo"}: {negativeMonths.map(m => m.label).join(", ")}
                        </p>
                      )}
                    </div>
                    <div className="bg-background px-5 py-3 grid grid-cols-3 gap-3 text-center text-sm border-t divide-x divide-border/50">
                      <div>
                        <p className="text-muted-foreground text-xs">Saldo inicial</p>
                        <p className="font-bold">{formatCurrency(runway.currentBankBalance)}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground text-xs">Bote pendiente</p>
                        <p className="font-bold text-orange-600">-{formatCurrency(runway.pendingBote)}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground text-xs">Tras bote</p>
                        <p className={cn("font-bold", runway.balanceAfterBote >= 0 ? "text-emerald-600" : "text-destructive")}>
                          {formatCurrency(runway.balanceAfterBote)}
                        </p>
                      </div>
                    </div>
                  </Card>
                );
              })()}

              {/* Tabla mes a mes */}
              <Card className="shadow-lg border-border/50 overflow-hidden">
                <CardHeader className="bg-muted/30 border-b py-3 px-4">
                  <CardTitle className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">Evolución mensual</CardTitle>
                </CardHeader>
                <div className="overflow-x-auto">
                  <div className="divide-y divide-border/40 min-w-[420px]">
                    {sortedRunwayMonths.map((m) => {
                      const netAfterAll = m.income - m.cleaningCosts - m.expenses;
                      return (
                      <div key={`${m.year}-${m.month}`} className={cn("px-4 py-3 space-y-2", !m.hasFunds && "bg-red-50/60 dark:bg-red-950/20")}>
                        {/* Mes + Saldo (solo en móvil visible en la primera línea) */}
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-3 min-w-[100px]">
                            <span className={cn("w-2 h-2 rounded-full flex-shrink-0", m.hasFunds ? "bg-emerald-500" : "bg-destructive")} />
                            <span className="font-semibold text-sm whitespace-nowrap">{m.label}</span>
                          </div>
                          <div className="md:hidden text-right">
                            <p className="text-xs text-muted-foreground">Saldo Final</p>
                            <span className={cn("font-bold text-xs whitespace-nowrap", m.hasFunds ? "text-emerald-600" : "text-destructive")}>
                              {formatCurrency(m.runningBalance)}
                            </span>
                          </div>
                        </div>
                        
                        {/* Sumandos: cada uno en su línea en móvil, en línea compartida en desktop */}
                        <div className="flex flex-col md:flex-row md:justify-center md:flex-1 gap-3 text-xs text-muted-foreground">
                          {m.income > 0 && <span className="text-emerald-600 font-medium whitespace-nowrap">+{formatCurrency(m.income)} neto</span>}
                          {m.cleaningCosts > 0 && <span className="text-orange-500 whitespace-nowrap">-{formatCurrency(m.cleaningCosts)} limp.</span>}
                          <span className="text-red-500 whitespace-nowrap">-{formatCurrency(m.expenses)} gastos</span>
                        </div>
                        
                        {/* Resultado final */}
                        <div className="flex flex-col md:flex-row md:justify-end md:pr-4 gap-2 text-xs">
                          <div className="flex items-center gap-2">
                            <span className="font-bold">=</span>
                            <span className={cn("font-bold", netAfterAll >= 0 ? "text-emerald-600" : "text-destructive")}>
                              {formatCurrency(netAfterAll)}
                            </span>
                          </div>
                        </div>
                        
                        {/* Saldo final (solo visible en desktop) */}
                        <div className="hidden md:flex items-center justify-between gap-2">
                          <div className="flex-1" />
                          <div className="text-right min-w-[90px]">
                            <span className={cn("font-bold text-sm whitespace-nowrap", m.hasFunds ? "text-emerald-600" : "text-destructive")}>
                              {formatCurrency(m.runningBalance)}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                    })}
                  </div>
                </div>
              </Card>
            </div>
          )}
        </div>
      </div>
    </Layout>
  );
}
