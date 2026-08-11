import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Layout } from "@/components/layout/Layout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatCurrency, formatDate } from "@/lib/utils";
import { Receipt, Plus, Edit2, Trash2 } from "lucide-react";

const API_BASE = ((import.meta.env as Record<string, string>).VITE_API_BASE_URL ?? "").replace(/\/$/, "");

const expensesConfigSchema = z.object({
  effectiveFrom: z.string().min(1, "Fecha requerida"),
  monthlyAmount: z.coerce.number().min(0, "Debe ser mayor o igual a 0"),
});

type ExpensesConfigFormValues = z.infer<typeof expensesConfigSchema>;

const oneOffExpenseSchema = z.object({
  date: z.string().min(1, "Fecha requerida"),
  amount: z.coerce.number().min(0.01, "Debe ser mayor que 0"),
  concept: z.string().trim().min(1, "Concepto requerido"),
  notes: z.string().optional(),
});

type OneOffExpenseFormValues = z.infer<typeof oneOffExpenseSchema>;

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

export default function Gastos() {
  const [year, setYear] = useState(new Date().getFullYear());

  const [expenses, setExpenses] = useState<ExpensesConfig[]>([]);
  const [expensesLoading, setExpensesLoading] = useState(true);
  const [editingPeriodicId, setEditingPeriodicId] = useState<number | null>(null);

  const [oneOffExpenses, setOneOffExpenses] = useState<OneOffExpense[]>([]);
  const [oneOffLoading, setOneOffLoading] = useState(true);
  const [editingOneOffId, setEditingOneOffId] = useState<number | null>(null);

  const expensesForm = useForm<ExpensesConfigFormValues>({
    resolver: zodResolver(expensesConfigSchema),
    defaultValues: { effectiveFrom: "", monthlyAmount: 0 },
  });

  const oneOffForm = useForm<OneOffExpenseFormValues>({
    resolver: zodResolver(oneOffExpenseSchema),
    defaultValues: { date: new Date().toISOString().split("T")[0], amount: 0, concept: "", notes: "" },
  });

  useEffect(() => {
    loadPeriodicExpenses();
  }, []);

  useEffect(() => {
    loadOneOffExpenses(year);
  }, [year]);

  const loadPeriodicExpenses = async () => {
    try {
      const res = await fetch(`${API_BASE}/api/settings/expenses`);
      if (res.ok) {
        const data = await res.json();
        setExpenses(data);
      }
    } finally {
      setExpensesLoading(false);
    }
  };

  const loadOneOffExpenses = async (selectedYear: number) => {
    setOneOffLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/expenses/one-off?year=${selectedYear}`);
      if (res.ok) {
        const data = await res.json();
        setOneOffExpenses(data);
      }
    } finally {
      setOneOffLoading(false);
    }
  };

  const onPeriodicSubmit = async (values: ExpensesConfigFormValues) => {
    const url = editingPeriodicId
      ? `${API_BASE}/api/settings/expenses/${editingPeriodicId}`
      : `${API_BASE}/api/settings/expenses`;
    const method = editingPeriodicId ? "PUT" : "POST";

    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(values),
    });

    if (!res.ok) {
      const error = await res.json();
      alert(error.error || "Error al guardar");
      return;
    }

    await loadPeriodicExpenses();
    expensesForm.reset({ effectiveFrom: "", monthlyAmount: 0 });
    setEditingPeriodicId(null);
  };

  const onOneOffSubmit = async (values: OneOffExpenseFormValues) => {
    const url = editingOneOffId
      ? `${API_BASE}/api/expenses/one-off/${editingOneOffId}`
      : `${API_BASE}/api/expenses/one-off`;
    const method = editingOneOffId ? "PUT" : "POST";

    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(values),
    });

    if (!res.ok) {
      const error = await res.json();
      alert(error.error || "Error al guardar");
      return;
    }

    await loadOneOffExpenses(year);
    oneOffForm.reset({ date: new Date().toISOString().split("T")[0], amount: 0, concept: "", notes: "" });
    setEditingOneOffId(null);
  };

  const editPeriodic = (config: ExpensesConfig) => {
    setEditingPeriodicId(config.id);
    expensesForm.reset({
      effectiveFrom: config.effectiveFrom,
      monthlyAmount: config.monthlyAmount,
    });
  };

  const editOneOff = (expense: OneOffExpense) => {
    setEditingOneOffId(expense.id);
    oneOffForm.reset({
      date: expense.date,
      amount: expense.amount,
      concept: expense.concept,
      notes: expense.notes ?? "",
    });
  };

  const deletePeriodic = async (id: number) => {
    if (!window.confirm("¿Eliminar este período de gastos?")) return;
    const res = await fetch(`${API_BASE}/api/settings/expenses/${id}`, { method: "DELETE" });
    if (res.ok) await loadPeriodicExpenses();
  };

  const deleteOneOff = async (id: number) => {
    if (!window.confirm("¿Eliminar este gasto puntual?")) return;
    const res = await fetch(`${API_BASE}/api/expenses/one-off/${id}`, { method: "DELETE" });
    if (res.ok) await loadOneOffExpenses(year);
  };

  const cancelPeriodicEdit = () => {
    setEditingPeriodicId(null);
    expensesForm.reset({ effectiveFrom: "", monthlyAmount: 0 });
  };

  const cancelOneOffEdit = () => {
    setEditingOneOffId(null);
    oneOffForm.reset({ date: new Date().toISOString().split("T")[0], amount: 0, concept: "", notes: "" });
  };

  const oneOffYearTotal = oneOffExpenses.reduce((acc, expense) => acc + expense.amount, 0);

  return (
    <Layout>
      <div className="mb-8">
        <h1 className="text-3xl font-display font-extrabold text-foreground flex items-center gap-3">
          <Receipt size={28} className="text-primary" />
          Gastos
        </h1>
        <p className="text-muted-foreground mt-1">Gestiona gastos por períodos y gastos puntuales</p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-8">
        <Card className="shadow-sm">
          <CardHeader className="bg-muted/30 border-b pb-4">
            <CardTitle>Gastos por períodos</CardTitle>
          </CardHeader>
          <CardContent className="p-6 space-y-6">
            {expensesLoading ? (
              <p className="text-muted-foreground text-sm">Cargando...</p>
            ) : (
              <>
                <form onSubmit={expensesForm.handleSubmit(onPeriodicSubmit)} className="space-y-4 border-b pb-6">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Fecha de inicio</Label>
                      <Input type="date" {...expensesForm.register("effectiveFrom")} />
                    </div>
                    <div className="space-y-2">
                      <Label>Gasto mensual (€)</Label>
                      <Input type="number" step="0.01" {...expensesForm.register("monthlyAmount")} />
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button type="submit" className="flex-1">
                      <Plus size={16} className="mr-2" /> {editingPeriodicId ? "Actualizar" : "Agregar"}
                    </Button>
                    {editingPeriodicId && (
                      <Button type="button" variant="outline" className="flex-1" onClick={cancelPeriodicEdit}>
                        Cancelar
                      </Button>
                    )}
                  </div>
                </form>

                <div className="space-y-2">
                  {expenses.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No hay períodos configurados</p>
                  ) : (
                    expenses.map((config) => (
                      <div key={config.id} className="flex items-center justify-between p-3 bg-muted/30 rounded-lg">
                        <div>
                          <p className="text-sm font-medium">Desde {formatDate(config.effectiveFrom)}</p>
                          <p className="text-sm text-muted-foreground">{formatCurrency(config.monthlyAmount)} / mes</p>
                        </div>
                        <div className="flex gap-2">
                          <Button size="sm" variant="ghost" onClick={() => editPeriodic(config)}><Edit2 size={16} /></Button>
                          <Button size="sm" variant="ghost" className="text-destructive" onClick={() => deletePeriodic(config.id)}><Trash2 size={16} /></Button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card className="shadow-sm">
          <CardHeader className="bg-muted/30 border-b pb-4">
            <div className="flex items-center justify-between gap-3">
              <CardTitle>Gastos puntuales</CardTitle>
              <Select value={year.toString()} onValueChange={(value) => setYear(parseInt(value, 10))}>
                <SelectTrigger className="w-28">
                  <SelectValue placeholder="Año" />
                </SelectTrigger>
                <SelectContent>
                  {[2023, 2024, 2025, 2026, 2027].map((y) => (
                    <SelectItem key={y} value={y.toString()}>{y}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </CardHeader>
          <CardContent className="p-6 space-y-6">
            <form onSubmit={oneOffForm.handleSubmit(onOneOffSubmit)} className="space-y-4 border-b pb-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Fecha</Label>
                  <Input type="date" {...oneOffForm.register("date")} />
                </div>
                <div className="space-y-2">
                  <Label>Importe (€)</Label>
                  <Input type="number" step="0.01" {...oneOffForm.register("amount")} />
                </div>
              </div>
              <div className="space-y-2">
                <Label>Concepto</Label>
                <Input {...oneOffForm.register("concept")} placeholder="Ej. Reparación grifo" />
              </div>
              <div className="space-y-2">
                <Label>Notas (Opcional)</Label>
                <Input {...oneOffForm.register("notes")} placeholder="Detalles adicionales" />
              </div>
              <div className="flex gap-2">
                <Button type="submit" className="flex-1">
                  <Plus size={16} className="mr-2" /> {editingOneOffId ? "Actualizar" : "Agregar"}
                </Button>
                {editingOneOffId && (
                  <Button type="button" variant="outline" className="flex-1" onClick={cancelOneOffEdit}>
                    Cancelar
                  </Button>
                )}
              </div>
            </form>

            {oneOffLoading ? (
              <p className="text-sm text-muted-foreground">Cargando...</p>
            ) : oneOffExpenses.length === 0 ? (
              <p className="text-sm text-muted-foreground">No hay gastos puntuales para {year}.</p>
            ) : (
              <div className="space-y-2">
                {oneOffExpenses.map((expense) => (
                  <div key={expense.id} className="flex items-center justify-between p-3 bg-muted/30 rounded-lg">
                    <div>
                      <p className="text-sm font-medium">{expense.concept}</p>
                      <p className="text-xs text-muted-foreground">{formatDate(expense.date)}{expense.notes ? ` · ${expense.notes}` : ""}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-amber-700">-{formatCurrency(expense.amount)}</span>
                      <Button size="sm" variant="ghost" onClick={() => editOneOff(expense)}><Edit2 size={16} /></Button>
                      <Button size="sm" variant="ghost" className="text-destructive" onClick={() => deleteOneOff(expense.id)}><Trash2 size={16} /></Button>
                    </div>
                  </div>
                ))}
                <div className="flex items-center justify-between p-3 border rounded-lg bg-amber-50/50">
                  <p className="text-sm font-semibold">Total {year}</p>
                  <span className="text-sm font-bold text-amber-800">-{formatCurrency(oneOffYearTotal)}</span>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </Layout>
  );
}
