import { useEffect, useRef, useState, type FormEvent } from "react";
import { Layout } from "@/components/layout/Layout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatCurrency, formatDate } from "@/lib/utils";
import { Bell, Check, Edit2, Plus, Receipt, RotateCcw, Trash2 } from "lucide-react";
import { authFetch } from "@/lib/auth-fetch";

const API_BASE = ((import.meta.env as Record<string, string>).VITE_API_BASE_URL ?? "").replace(/\/$/, "");
const monthsOfYear = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
type VatTreatment = "with_vat" | "no_vat" | "unknown";
type ExpenseStatus = "pending" | "confirmed";
type Frequency = "monthly" | "quarterly" | "annual";

interface Expense {
  id: number;
  concept: string;
  date: string;
  amount: number;
  vatTreatment: VatTreatment;
  vatRate: number | null;
  vatDeductible: boolean;
  status: ExpenseStatus;
  notes: string | null;
  documentType: string | null;
  recurrenceId: number | null;
  emailNotificationStatus: string;
  emailNotificationError: string | null;
}

interface RecurringExpense {
  id: number;
  concept: string;
  frequency: Frequency;
  dayOfMonth: number;
  monthOfYear: number | null;
  startDate: string;
  endDate: string | null;
  amount: number | null;
  vatTreatment: VatTreatment;
  vatRate: number | null;
  vatDeductible: boolean;
  emailNotification: boolean;
  notes: string | null;
  active: boolean;
  amounts: { id: number; amount: number; effectiveFrom: string }[];
}

interface ExpenseForm {
  concept: string;
  date: string;
  amount: string;
  vatTreatment: VatTreatment;
  vatRate: string;
  vatDeductible: boolean;
  notes: string;
  documentType: string;
}

interface RecurringForm {
  concept: string;
  frequency: Frequency;
  dayOfMonth: string;
  monthOfYear: string;
  startDate: string;
  endDate: string;
  amount: string;
  amountEffectiveFrom: string;
  vatTreatment: VatTreatment;
  vatRate: string;
  vatDeductible: boolean;
  emailNotification: boolean;
  notes: string;
}

interface VatSummary {
  expenseCount: number;
  vatIdentified: number;
  vatDeductible: number;
  expenses: Expense[];
}

interface LegacyExpenseConfig {
  id: number;
  effectiveFrom: string;
  monthlyAmount: number;
}

const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const firstDayOfNextMonth = () => {
  const date = new Date();
  date.setDate(1);
  date.setMonth(date.getMonth() + 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-01`;
};
const emptyExpenseForm = (): ExpenseForm => ({
  concept: "",
  date: today(),
  amount: "",
  vatTreatment: "unknown",
  vatRate: "",
  vatDeductible: false,
  notes: "",
  documentType: "",
});
const emptyRecurringForm = (): RecurringForm => ({
  concept: "",
  frequency: "monthly",
  dayOfMonth: String(new Date().getDate()),
  monthOfYear: String(new Date().getMonth() + 1),
  startDate: today(),
  endDate: "",
  amount: "",
  amountEffectiveFrom: today(),
  vatTreatment: "unknown",
  vatRate: "",
  vatDeductible: false,
  emailNotification: true,
  notes: "",
});

function vatLabel(expense: Pick<Expense, "vatTreatment" | "vatRate" | "vatDeductible">) {
  if (expense.vatTreatment === "unknown") return "Pendiente de clasificar";
  if (expense.vatTreatment === "no_vat") return "Sin IVA";
  return `${expense.vatRate}%${expense.vatDeductible ? " · deducible" : " · no deducible"}`;
}

function vatFields(treatment: VatTreatment, rate: string, deductible: boolean) {
  return {
    vatTreatment: treatment,
    vatRate: treatment === "with_vat" ? Number(rate) : null,
    vatDeductible: treatment === "with_vat" && deductible,
  };
}

export default function Gastos() {
  const [activeTab, setActiveTab] = useState<"expenses" | "recurring" | "vat">("expenses");
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [recurringExpenses, setRecurringExpenses] = useState<RecurringExpense[]>([]);
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [quarter, setQuarter] = useState(Math.floor(new Date().getMonth() / 3) + 1);
  const [vatSummary, setVatSummary] = useState<VatSummary | null>(null);
  const [legacyExpenseConfigs, setLegacyExpenseConfigs] = useState<LegacyExpenseConfig[]>([]);
  const [expenseForm, setExpenseForm] = useState<ExpenseForm>(emptyExpenseForm);
  const [recurringForm, setRecurringForm] = useState<RecurringForm>(emptyRecurringForm);
  const [editingExpenseId, setEditingExpenseId] = useState<number | null>(null);
  const [editingRecurringId, setEditingRecurringId] = useState<number | null>(null);
  const expenseFormCardRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const loadExpenses = async () => {
    const response = await authFetch(`${API_BASE}/api/expenses?year=${selectedYear}`);
    if (!response.ok) throw new Error("No se pudieron cargar los gastos");
    setExpenses(await response.json());
  };
  const loadRecurringExpenses = async () => {
    const response = await authFetch(`${API_BASE}/api/recurring-expenses`);
    if (!response.ok) throw new Error("No se pudieron cargar los gastos recurrentes");
    setRecurringExpenses(await response.json());
  };
  const loadVatSummary = async () => {
    const response = await authFetch(`${API_BASE}/api/expenses/vat-summary?year=${selectedYear}&quarter=${quarter}`);
    if (!response.ok) throw new Error("No se pudo cargar el resumen de IVA");
    setVatSummary(await response.json());
  };
  const loadLegacyExpenseConfigs = async () => {
    const response = await authFetch(`${API_BASE}/api/settings/expenses`);
    if (!response.ok) throw new Error("No se pudieron cargar las previsiones anteriores");
    setLegacyExpenseConfigs(await response.json());
  };

  const reload = async () => {
    setLoading(true);
    setError("");
    try {
      await Promise.all([loadExpenses(), loadRecurringExpenses(), loadVatSummary(), loadLegacyExpenseConfigs()]);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Error al cargar los gastos");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void reload();
  }, [selectedYear, quarter]);

  useEffect(() => {
    if (editingExpenseId !== null && activeTab === "expenses") {
      expenseFormCardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [activeTab, editingExpenseId]);

  const saveExpense = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    const existing = expenses.find((item) => item.id === editingExpenseId);
    try {
      const response = await authFetch(
        `${API_BASE}/api/expenses${editingExpenseId ? `/${editingExpenseId}` : ""}`,
        {
          method: editingExpenseId ? "PUT" : "POST",
          body: JSON.stringify({
            concept: expenseForm.concept,
            date: expenseForm.date,
            amount: Number(expenseForm.amount),
            ...vatFields(expenseForm.vatTreatment, expenseForm.vatRate, expenseForm.vatDeductible),
            notes: expenseForm.notes || null,
            documentType: expenseForm.documentType || null,
            status: existing?.status ?? "confirmed",
          }),
        },
      );
      if (!response.ok) {
        const result = await response.json();
        throw new Error(typeof result.error === "string" ? result.error : "No se pudo guardar el gasto");
      }
      setExpenseForm(emptyExpenseForm());
      setEditingExpenseId(null);
      await reload();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Error al guardar el gasto");
    } finally {
      setSaving(false);
    }
  };

  const saveRecurring = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const response = await authFetch(
        `${API_BASE}/api/recurring-expenses${editingRecurringId ? `/${editingRecurringId}` : ""}`,
        {
          method: editingRecurringId ? "PUT" : "POST",
          body: JSON.stringify({
            concept: recurringForm.concept,
            frequency: recurringForm.frequency,
            dayOfMonth: Number(recurringForm.dayOfMonth),
            monthOfYear: recurringForm.frequency === "monthly" ? null : Number(recurringForm.monthOfYear),
            startDate: recurringForm.startDate,
            endDate: recurringForm.endDate || null,
            amount: Number(recurringForm.amount),
            amountEffectiveFrom: recurringForm.amountEffectiveFrom,
            ...vatFields(recurringForm.vatTreatment, recurringForm.vatRate, recurringForm.vatDeductible),
            emailNotification: recurringForm.emailNotification,
            notes: recurringForm.notes || null,
          }),
        },
      );
      if (!response.ok) {
        const result = await response.json();
        throw new Error(typeof result.error === "string" ? result.error : "No se pudo guardar el gasto recurrente");
      }
      setRecurringForm(emptyRecurringForm());
      setEditingRecurringId(null);
      await reload();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Error al guardar el gasto recurrente");
    } finally {
      setSaving(false);
    }
  };

  const editExpense = (expense: Expense) => {
    setEditingExpenseId(expense.id);
    setExpenseForm({
      concept: expense.concept,
      date: expense.date,
      amount: String(expense.amount),
      vatTreatment: expense.vatTreatment,
      vatRate: expense.vatRate == null ? "" : String(expense.vatRate),
      vatDeductible: expense.vatDeductible,
      notes: expense.notes ?? "",
      documentType: expense.documentType ?? "",
    });
    setActiveTab("expenses");
  };

  const editRecurring = (recurrence: RecurringExpense) => {
    setEditingRecurringId(recurrence.id);
    setRecurringForm({
      concept: recurrence.concept,
      frequency: recurrence.frequency,
      dayOfMonth: String(recurrence.dayOfMonth),
      monthOfYear: String(recurrence.monthOfYear ?? 1),
      startDate: recurrence.startDate,
      endDate: recurrence.endDate ?? "",
      amount: recurrence.amount == null ? "" : String(recurrence.amount),
      amountEffectiveFrom: today() < recurrence.startDate ? recurrence.startDate : today(),
      vatTreatment: recurrence.vatTreatment,
      vatRate: recurrence.vatRate == null ? "" : String(recurrence.vatRate),
      vatDeductible: recurrence.vatDeductible,
      emailNotification: recurrence.emailNotification,
      notes: recurrence.notes ?? "",
    });
  };

  const confirmPendingExpense = async (expense: Expense) => {
    try {
      const response = await authFetch(`${API_BASE}/api/expenses/${expense.id}`, {
        method: "PUT",
        body: JSON.stringify({ ...expense, status: "confirmed" }),
      });
      if (!response.ok) throw new Error("No se pudo confirmar el gasto");
      await reload();
    } catch (confirmError) {
      setError(confirmError instanceof Error ? confirmError.message : "Error al confirmar el gasto");
    }
  };

  const deleteExpense = async (expense: Expense) => {
    if (!window.confirm(`¿Eliminar el gasto «${expense.concept}»?`)) return;
    const response = await authFetch(`${API_BASE}/api/expenses/${expense.id}`, { method: "DELETE" });
    if (!response.ok) {
      setError("No se pudo eliminar el gasto");
      return;
    }
    await reload();
  };

  const toggleRecurring = async (recurrence: RecurringExpense) => {
    const response = await authFetch(`${API_BASE}/api/recurring-expenses/${recurrence.id}/active`, {
      method: "PATCH",
      body: JSON.stringify({ active: !recurrence.active }),
    });
    if (!response.ok) {
      setError("No se pudo actualizar el gasto recurrente");
      return;
    }
    await reload();
  };

  const resendNotification = async (expense: Expense) => {
    const response = await authFetch(`${API_BASE}/api/expenses/${expense.id}/resend-notification`, {
      method: "POST",
    });
    if (!response.ok) {
      const result = await response.json();
      setError(typeof result.error === "string" ? result.error : "No se pudo enviar el correo");
      return;
    }
    await reload();
  };

  const stopLegacyForecast = async () => {
    const effectiveFrom = firstDayOfNextMonth();
    const latestConfig = [...legacyExpenseConfigs]
      .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))
      .at(-1);
    if (!latestConfig || latestConfig.monthlyAmount <= 0) return;
    if (!window.confirm(
      `¿Finalizar la previsión mensual antigua de ${formatCurrency(latestConfig.monthlyAmount)} desde el ${formatDate(effectiveFrom)}? Hazlo cuando hayas configurado como gastos recurrentes todos los conceptos incluidos en esa previsión. Los meses anteriores se conservan.`,
    )) return;

    const existing = legacyExpenseConfigs.find((item) => item.effectiveFrom === effectiveFrom);
    const response = await authFetch(
      `${API_BASE}/api/settings/expenses${existing ? `/${existing.id}` : ""}`,
      {
        method: existing ? "PUT" : "POST",
        body: JSON.stringify({ effectiveFrom, monthlyAmount: 0 }),
      },
    );
    if (!response.ok) {
      const result = await response.json();
      setError(typeof result.error === "string" ? result.error : "No se pudo finalizar la previsión anterior");
      return;
    }
    await reload();
  };

  const pendingExpenses = expenses.filter((expense) => expense.status === "pending");
  const confirmedExpenses = expenses.filter((expense) => expense.status === "confirmed");
  const totalYearExpenses = confirmedExpenses.reduce((sum, expense) => sum + expense.amount, 0);
  const monthlyRecurringExpenses = recurringExpenses.reduce((sum, recurrence) => {
    if (!recurrence.active || recurrence.amount == null) return sum;
    return sum + recurrence.amount / (recurrence.frequency === "annual" ? 12 : recurrence.frequency === "quarterly" ? 3 : 1);
  }, 0);

  return (
    <Layout>
      <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-3 text-3xl font-display font-extrabold text-foreground">
            <Receipt size={28} className="text-primary" />
            Gastos
          </h1>
          <p className="mt-1 text-muted-foreground">Gastos registrados, pendientes y gastos recurrentes</p>
        </div>
        <Button onClick={() => { setActiveTab("expenses"); setExpenseForm(emptyExpenseForm()); setEditingExpenseId(null); }}>
          <Plus size={16} className="mr-2" /> Nuevo gasto
        </Button>
      </div>

      <div className="mb-6 flex flex-wrap gap-2 border-b">
        {([
          ["expenses", `Gastos registrados${pendingExpenses.length ? ` · ${pendingExpenses.length} pendientes` : ""}`],
          ["recurring", "Gastos recurrentes"],
          ["vat", "Resumen de IVA"],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            className={`border-b-2 px-4 py-3 text-sm font-medium ${activeTab === key ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}
            onClick={() => setActiveTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <p role="alert" className="mb-4 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
      {loading ? <p className="py-8 text-sm text-muted-foreground">Cargando gastos...</p> : (
        <>
          {activeTab === "expenses" && (
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
              <Card ref={expenseFormCardRef}>
                <CardHeader><CardTitle>{editingExpenseId ? "Editar gasto" : "Registrar gasto"}</CardTitle></CardHeader>
                <CardContent>
                  <form onSubmit={saveExpense} className="space-y-4">
                    <div className="space-y-2"><Label>Concepto</Label><Input required value={expenseForm.concept} onChange={(e) => setExpenseForm({ ...expenseForm, concept: e.target.value })} placeholder="Ej. Alquiler del trastero" /></div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-2"><Label>Fecha</Label><Input required type="date" value={expenseForm.date} onChange={(e) => setExpenseForm({ ...expenseForm, date: e.target.value })} /></div>
                      <div className="space-y-2"><Label>Importe total (€)</Label><Input required type="number" min="0.01" step="0.01" value={expenseForm.amount} onChange={(e) => setExpenseForm({ ...expenseForm, amount: e.target.value })} /></div>
                    </div>
                    <div className="space-y-2">
                      <Label>IVA</Label>
                      <select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={expenseForm.vatTreatment} onChange={(e) => setExpenseForm({ ...expenseForm, vatTreatment: e.target.value as VatTreatment, vatRate: "", vatDeductible: false })}>
                        <option value="unknown">Pendiente de clasificar</option>
                        <option value="no_vat">Sin IVA / no aplicable</option>
                        <option value="with_vat">Con IVA incluido</option>
                      </select>
                    </div>
                    {expenseForm.vatTreatment === "with_vat" && (
                      <div className="grid grid-cols-2 items-end gap-3">
                        <div className="space-y-2"><Label>Porcentaje de IVA</Label><Input required type="number" min="0" max="100" step="0.01" value={expenseForm.vatRate} onChange={(e) => setExpenseForm({ ...expenseForm, vatRate: e.target.value })} /></div>
                        <label className="flex h-10 items-center gap-2 text-sm"><input type="checkbox" checked={expenseForm.vatDeductible} onChange={(e) => setExpenseForm({ ...expenseForm, vatDeductible: e.target.checked })} /> IVA deducible</label>
                      </div>
                    )}
                    <div className="space-y-2">
                      <Label>Justificante</Label>
                      <select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={expenseForm.documentType} onChange={(e) => setExpenseForm({ ...expenseForm, documentType: e.target.value })}>
                        <option value="">Sin especificar</option><option value="invoice">Factura</option><option value="receipt">Recibo / cargo</option><option value="none">Sin justificante</option>
                      </select>
                    </div>
                    <div className="space-y-2"><Label>Notas (opcional)</Label><Input value={expenseForm.notes} onChange={(e) => setExpenseForm({ ...expenseForm, notes: e.target.value })} /></div>
                    <div className="flex gap-2">
                      <Button type="submit" disabled={saving} className="flex-1">{saving ? "Guardando..." : editingExpenseId ? "Guardar cambios" : "Registrar gasto"}</Button>
                      {editingExpenseId && <Button type="button" variant="outline" onClick={() => { setEditingExpenseId(null); setExpenseForm(emptyExpenseForm()); }}>Cancelar</Button>}
                    </div>
                  </form>
                </CardContent>
              </Card>

              <div className="space-y-6">
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between space-y-0">
                    <CardTitle>Por revisar ({pendingExpenses.length})</CardTitle>
                    <select className="h-9 rounded-md border bg-background px-2 text-sm" value={selectedYear} onChange={(e) => setSelectedYear(Number(e.target.value))}>
                      {[2024, 2025, 2026, 2027, 2028].map((year) => <option key={year}>{year}</option>)}
                    </select>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {pendingExpenses.length === 0 ? <p className="text-sm text-muted-foreground">No hay gastos pendientes para {selectedYear}.</p> : pendingExpenses.map((expense) => (
                      <div key={expense.id} className="rounded-lg border border-amber-200 bg-amber-50/50 p-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div><p className="font-medium">{expense.concept}</p><p className="text-xs text-muted-foreground">{formatDate(expense.date)} · {vatLabel(expense)}</p></div>
                          <span className="font-semibold">{formatCurrency(expense.amount)}</span>
                        </div>
                        {expense.emailNotificationStatus === "failed" && (
                          <div className="mt-2 flex items-center justify-between gap-2 text-xs text-destructive">
                            <span>{expense.emailNotificationError || "No se pudo enviar el aviso"}</span>
                            <Button size="sm" variant="outline" onClick={() => void resendNotification(expense)}><Bell size={14} className="mr-1" /> Reintentar email</Button>
                          </div>
                        )}
                        <div className="mt-3 flex justify-end gap-2">
                          <Button size="sm" variant="outline" onClick={() => editExpense(expense)}><Edit2 size={14} className="mr-1" /> Revisar</Button>
                          <Button size="sm" onClick={() => void confirmPendingExpense(expense)}><Check size={14} className="mr-1" /> Confirmar</Button>
                        </div>
                      </div>
                    ))}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="flex flex-row items-center justify-between space-y-0">
                    <CardTitle>Gastos registrados</CardTitle>
                    <span className="text-sm font-semibold">{formatCurrency(totalYearExpenses)}</span>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {confirmedExpenses.length === 0 ? <p className="text-sm text-muted-foreground">No hay gastos registrados para {selectedYear}.</p> : confirmedExpenses.map((expense) => (
                      <div key={expense.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/30 p-3">
                        <div className="min-w-0"><p className="text-sm font-medium">{expense.concept}</p><p className="text-xs text-muted-foreground">{formatDate(expense.date)} · {vatLabel(expense)}{expense.documentType ? ` · ${expense.documentType === "invoice" ? "Factura" : expense.documentType === "receipt" ? "Recibo" : "Sin justificante"}` : ""}</p></div>
                        <div className="flex items-center gap-2"><span className="text-sm font-semibold">{formatCurrency(expense.amount)}</span><Button size="sm" variant="ghost" onClick={() => editExpense(expense)} aria-label="Editar gasto"><Edit2 size={15} /></Button><Button size="sm" variant="ghost" className="text-destructive" onClick={() => void deleteExpense(expense)} aria-label="Eliminar gasto"><Trash2 size={15} /></Button></div>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </div>
            </div>
          )}

          {activeTab === "recurring" && (
            <div className="space-y-6">
              {legacyExpenseConfigs.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm">
                  <p className="max-w-3xl text-amber-950">
                    La previsión mensual anterior sigue activa y se incluye en las previsiones. Cuando hayas creado un gasto recurrente para cada concepto que contenía, puedes finalizarla para evitar contar los importes dos veces. Los gastos históricos no se borran.
                  </p>
                  <Button variant="outline" onClick={() => void stopLegacyForecast()}>Finalizar previsión anterior</Button>
                </div>
              )}
              <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
              <Card>
                <CardHeader><CardTitle>{editingRecurringId ? "Editar gasto recurrente" : "Nuevo gasto recurrente"}</CardTitle></CardHeader>
                <CardContent>
                  <form onSubmit={saveRecurring} className="space-y-4">
                    <div className="space-y-2"><Label>Concepto</Label><Input required value={recurringForm.concept} onChange={(e) => setRecurringForm({ ...recurringForm, concept: e.target.value })} placeholder="Ej. Internet, IBI, hipoteca" /></div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-2"><Label>Frecuencia</Label><select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={recurringForm.frequency} onChange={(e) => setRecurringForm({ ...recurringForm, frequency: e.target.value as Frequency })}><option value="monthly">Mensual</option><option value="quarterly">Trimestral</option><option value="annual">Anual</option></select></div>
                      <div className="space-y-2"><Label>Día del cargo</Label><Input required type="number" min="1" max="31" value={recurringForm.dayOfMonth} onChange={(e) => setRecurringForm({ ...recurringForm, dayOfMonth: e.target.value })} /></div>
                    </div>
                    {recurringForm.frequency !== "monthly" && <div className="space-y-2"><Label>{recurringForm.frequency === "annual" ? "Mes" : "Mes de inicio del ciclo trimestral"}</Label><select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={recurringForm.monthOfYear} onChange={(e) => setRecurringForm({ ...recurringForm, monthOfYear: e.target.value })}>{monthsOfYear.map((month, i) => <option key={month} value={i + 1}>{month}</option>)}</select></div>}
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-2"><Label>Empieza</Label><Input required type="date" value={recurringForm.startDate} onChange={(e) => {
                        const startDate = e.target.value;
                        setRecurringForm((current) => ({
                          ...current,
                          startDate,
                          amountEffectiveFrom: current.amountEffectiveFrom < startDate ? startDate : current.amountEffectiveFrom,
                        }));
                      }} /></div>
                      <div className="space-y-2"><Label>Final (opcional)</Label><Input type="date" value={recurringForm.endDate} onChange={(e) => setRecurringForm({ ...recurringForm, endDate: e.target.value })} /></div>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-2"><Label>Importe estimado (€)</Label><Input required type="number" min="0.01" step="0.01" value={recurringForm.amount} onChange={(e) => setRecurringForm({ ...recurringForm, amount: e.target.value })} /></div>
                      <div className="space-y-2"><Label>Importe vigente desde</Label><Input required type="date" value={recurringForm.amountEffectiveFrom} onChange={(e) => setRecurringForm({ ...recurringForm, amountEffectiveFrom: e.target.value })} /></div>
                    </div>
                    <div className="space-y-2"><Label>IVA habitual</Label><select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={recurringForm.vatTreatment} onChange={(e) => setRecurringForm({ ...recurringForm, vatTreatment: e.target.value as VatTreatment, vatRate: "", vatDeductible: false })}><option value="unknown">Pendiente de clasificar</option><option value="no_vat">Sin IVA / no aplicable</option><option value="with_vat">Con IVA incluido</option></select></div>
                    {recurringForm.vatTreatment === "with_vat" && <div className="grid grid-cols-2 items-end gap-3"><div className="space-y-2"><Label>Porcentaje de IVA</Label><Input required type="number" min="0" max="100" step="0.01" value={recurringForm.vatRate} onChange={(e) => setRecurringForm({ ...recurringForm, vatRate: e.target.value })} /></div><label className="flex h-10 items-center gap-2 text-sm"><input type="checkbox" checked={recurringForm.vatDeductible} onChange={(e) => setRecurringForm({ ...recurringForm, vatDeductible: e.target.checked })} /> IVA deducible</label></div>}
                    <div className="space-y-1"><label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" checked={recurringForm.emailNotification} onChange={(e) => setRecurringForm({ ...recurringForm, emailNotification: e.target.checked })} /><span>Enviar un email cuando se cree el gasto pendiente</span></label><p className="text-xs text-muted-foreground">En la fecha programada se crea un gasto en estado pendiente. Si activas el aviso, se envía un correo para que lo revises y confirmes en esta página. El envío requiere que Gmail esté conectado y que la autorización incluya permiso de envío.</p></div>
                    <div className="space-y-2"><Label>Notas (opcional)</Label><Input value={recurringForm.notes} onChange={(e) => setRecurringForm({ ...recurringForm, notes: e.target.value })} /></div>
                    <div className="flex gap-2"><Button type="submit" disabled={saving} className="flex-1">{saving ? "Guardando..." : editingRecurringId ? "Guardar y registrar cambio" : "Crear gasto recurrente"}</Button>{editingRecurringId && <Button type="button" variant="outline" onClick={() => { setEditingRecurringId(null); setRecurringForm(emptyRecurringForm()); }}>Cancelar</Button>}</div>
                    {editingRecurringId && <p className="text-xs text-muted-foreground">El nuevo importe se aplicará desde la fecha indicada; los gastos ya registrados no cambiarán.</p>}
                  </form>
                </CardContent>
              </Card>
              <Card>
                <CardHeader><CardTitle>Gastos recurrentes configurados</CardTitle></CardHeader>
                <CardContent className="space-y-3">
                  {recurringExpenses.length === 0 ? <p className="text-sm text-muted-foreground">Todavía no hay gastos recurrentes.</p> : recurringExpenses.map((recurrence) => (
                    <div key={recurrence.id} className={`rounded-lg border p-4 ${recurrence.active ? "" : "opacity-60"}`}>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div><p className="font-medium">{recurrence.concept}</p><p className="text-xs text-muted-foreground">{recurrence.frequency === "monthly" ? `Mensual · día ${recurrence.dayOfMonth}` : recurrence.frequency === "annual" ? `Anual · día ${recurrence.dayOfMonth}/${recurrence.monthOfYear}` : `Trimestral · día ${recurrence.dayOfMonth} · ciclo desde ${monthsOfYear[(recurrence.monthOfYear ?? 1) - 1]}`} · desde {formatDate(recurrence.startDate)}</p><p className="mt-1 text-xs text-muted-foreground">{vatLabel(recurrence)} · {recurrence.emailNotification ? "Aviso por email activado" : "Sin aviso por email"}</p></div>
                        <div className="text-right"><p className="font-semibold">{recurrence.amount == null ? "Sin importe" : formatCurrency(recurrence.amount)}</p><p className="text-xs text-muted-foreground">{recurrence.active ? "Activo" : "Pausado"}</p></div>
                      </div>
                      {recurrence.amounts.length > 1 && <div className="mt-3 border-t pt-2 text-xs text-muted-foreground"><p>Historial de importes</p>{recurrence.amounts.map((amount) => <span key={amount.id} className="mr-3">{formatDate(amount.effectiveFrom)}: {formatCurrency(amount.amount)}</span>)}</div>}
                      <div className="mt-3 flex justify-end gap-2"><Button size="sm" variant="outline" onClick={() => editRecurring(recurrence)}><Edit2 size={14} className="mr-1" /> Editar</Button><Button size="sm" variant="ghost" onClick={() => void toggleRecurring(recurrence)}><RotateCcw size={14} className="mr-1" /> {recurrence.active ? "Pausar" : "Reactivar"}</Button></div>
                    </div>
                  ))}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                    <div><p className="font-semibold">Media mensual estimada</p><p className="text-xs text-muted-foreground">Los importes trimestrales se prorratean entre 3 meses y los anuales entre 12; se excluyen gastos pausados o sin importe.</p></div>
                    <p className="text-lg font-bold">{formatCurrency(monthlyRecurringExpenses)}</p>
                  </div>
                </CardContent>
              </Card>
              </div>
            </div>
          )}

          {activeTab === "vat" && (
            <div className="space-y-6">
              <div className="flex flex-wrap gap-3">
                <select className="h-10 rounded-md border bg-background px-3 text-sm" value={selectedYear} onChange={(e) => setSelectedYear(Number(e.target.value))}>{[2024, 2025, 2026, 2027, 2028].map((year) => <option key={year}>{year}</option>)}</select>
                <select className="h-10 rounded-md border bg-background px-3 text-sm" value={quarter} onChange={(e) => setQuarter(Number(e.target.value))}>{[1, 2, 3, 4].map((item) => <option key={item} value={item}>{item}.º trimestre</option>)}</select>
              </div>
              <div className="grid gap-4 md:grid-cols-3">
                <Card><CardHeader><CardTitle className="text-sm">Gastos confirmados</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">{vatSummary?.expenseCount ?? 0}</p><p className="text-xs text-muted-foreground">En el trimestre seleccionado</p></CardContent></Card>
                <Card><CardHeader><CardTitle className="text-sm">IVA identificado</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">{formatCurrency(vatSummary?.vatIdentified ?? 0)}</p><p className="text-xs text-muted-foreground">Calculado desde importes con IVA incluido</p></CardContent></Card>
                <Card><CardHeader><CardTitle className="text-sm">IVA marcado como deducible</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold text-primary">{formatCurrency(vatSummary?.vatDeductible ?? 0)}</p><p className="text-xs text-muted-foreground">Revisa justificantes y clasificación fiscal</p></CardContent></Card>
              </div>
              <Card><CardHeader><CardTitle>Detalle de gastos confirmados</CardTitle></CardHeader><CardContent className="space-y-2">
                {(vatSummary?.expenses ?? []).length === 0 ? <p className="text-sm text-muted-foreground">No hay gastos confirmados en este trimestre.</p> : (vatSummary?.expenses ?? []).map((expense) => <div key={expense.id} className="flex flex-wrap items-center justify-between gap-3 border-b py-2 last:border-0"><div><p className="text-sm font-medium">{expense.concept}</p><p className="text-xs text-muted-foreground">{formatDate(expense.date)} · {vatLabel(expense)}</p></div><div className="flex items-center gap-4"><span className="text-sm">{formatCurrency(expense.amount)}</span><Button size="sm" variant="outline" onClick={() => editExpense(expense)}>Editar</Button></div></div>)}
                <p className="pt-3 text-xs text-muted-foreground">Este resumen es informativo y se basa en los datos introducidos; no determina por sí mismo la deducibilidad fiscal.</p>
              </CardContent></Card>
            </div>
          )}
        </>
      )}
    </Layout>
  );
}
