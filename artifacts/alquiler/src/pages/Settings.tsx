import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Layout } from "@/components/layout/Layout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Settings as SettingsIcon, Save, CheckCircle2, Plus, Edit2, Trash2 } from "lucide-react";

const BASE_URL = import.meta.env.BASE_URL ?? "/";

const appSettingsSchema = z.object({
  monthlyExpenses: z.coerce.number().min(0, "Debe ser mayor o igual a 0"),
});
type AppSettingsFormValues = z.infer<typeof appSettingsSchema>;

const expensesConfigSchema = z.object({
  effectiveFrom: z.string().min(1, "Fecha requerida"),
  monthlyAmount: z.coerce.number().min(0, "Debe ser mayor o igual a 0"),
});
type ExpensesConfigFormValues = z.infer<typeof expensesConfigSchema>;

interface ExpensesConfig {
  id: number;
  effectiveFrom: string;
  monthlyAmount: number;
}

export default function Settings() {
  const [appSaved, setAppSaved] = useState(false);
  const [appLoading, setAppLoading] = useState(true);
  const [expenses, setExpenses] = useState<ExpensesConfig[]>([]);
  const [expensesLoading, setExpensesLoading] = useState(true);
  const [editingId, setEditingId] = useState<number | null>(null);

  const appForm = useForm<AppSettingsFormValues>({
    resolver: zodResolver(appSettingsSchema),
    defaultValues: { monthlyExpenses: 670 },
  });

  const expensesForm = useForm<ExpensesConfigFormValues>({
    resolver: zodResolver(expensesConfigSchema),
    defaultValues: { effectiveFrom: "", monthlyAmount: 0 },
  });

  useEffect(() => {
    fetch(`${BASE_URL}api/settings/app`)
      .then((r) => r.json())
      .then((data) => {
        appForm.reset({ monthlyExpenses: data.monthlyExpenses });
        setAppLoading(false);
      })
      .catch(() => setAppLoading(false));
  }, [appForm]);

  useEffect(() => {
    loadExpenses();
  }, []);

  const loadExpenses = async () => {
    try {
      const res = await fetch(`${BASE_URL}api/settings/expenses`);
      if (res.ok) {
        const data = await res.json();
        setExpenses(data);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setExpensesLoading(false);
    }
  };

  const onAppSubmit = async (values: AppSettingsFormValues) => {
    const res = await fetch(`${BASE_URL}api/settings/app`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(values),
    });
    if (res.ok) {
      setAppSaved(true);
      setTimeout(() => setAppSaved(false), 2500);
    }
  };

  const onExpensesSubmit = async (values: ExpensesConfigFormValues) => {
    const url = editingId
      ? `${BASE_URL}api/settings/expenses/${editingId}`
      : `${BASE_URL}api/settings/expenses`;
    const method = editingId ? "PUT" : "POST";

    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(values),
    });

    if (res.ok) {
      await loadExpenses();
      expensesForm.reset();
      setEditingId(null);
    } else {
      const error = await res.json();
      alert(error.error || "Error al guardar");
    }
  };

  const handleEdit = (config: ExpensesConfig) => {
    setEditingId(config.id);
    expensesForm.reset({
      effectiveFrom: config.effectiveFrom,
      monthlyAmount: config.monthlyAmount,
    });
  };

  const handleDelete = async (id: number) => {
    if (confirm("¿Eliminar este período de gastos?")) {
      const res = await fetch(`${BASE_URL}api/settings/expenses/${id}`, {
        method: "DELETE",
      });
      if (res.ok) {
        await loadExpenses();
      }
    }
  };

  const handleCancel = () => {
    setEditingId(null);
    expensesForm.reset();
  };

  return (
    <Layout>
      <div className="mb-8">
        <h1 className="text-3xl font-display font-extrabold text-foreground flex items-center gap-3">
          <SettingsIcon size={28} className="text-primary" />
          Ajustes
        </h1>
        <p className="text-muted-foreground mt-1">Configuración general de la aplicación</p>
      </div>

      <div className="max-w-2xl space-y-6">
        {/* Gastos Mensuales Fijos */}
        <Card className="shadow-sm">
          <CardHeader className="bg-muted/30 border-b pb-4">
            <CardTitle className="flex items-center gap-2 text-base">
              Gastos Mensuales Fijos
            </CardTitle>
          </CardHeader>
          <CardContent className="p-6">
            {appLoading ? (
              <p className="text-muted-foreground text-sm">Cargando...</p>
            ) : (
              <form onSubmit={appForm.handleSubmit(onAppSubmit)} className="space-y-6">
                <div className="space-y-2">
                  <Label className="text-base font-semibold">Gastos mensuales fijos (€)</Label>
                  <p className="text-xs text-muted-foreground">
                    Hipoteca, suministros, comunidad, etc. Se usará como valor por defecto en la Previsión de Saldo y como referencia en el gráfico mensual.
                  </p>
                  <div className="relative">
                    <span className="absolute left-3 top-3 text-muted-foreground font-medium">€</span>
                    <Input
                      type="number"
                      step="0.01"
                      className="pl-8 h-12 text-lg font-bold"
                      placeholder="670.00"
                      {...appForm.register("monthlyExpenses")}
                    />
                  </div>
                  {appForm.formState.errors.monthlyExpenses && (
                    <span className="text-sm text-destructive">{appForm.formState.errors.monthlyExpenses.message}</span>
                  )}
                </div>

                <Button type="submit" className="w-full h-11 text-base font-semibold" disabled={appForm.formState.isSubmitting}>
                  {appSaved ? (
                    <span className="flex items-center gap-2 text-emerald-100">
                      <CheckCircle2 size={18} /> Guardado
                    </span>
                  ) : (
                    <span className="flex items-center gap-2">
                      <Save size={18} /> Guardar
                    </span>
                  )}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>

        {/* Gastos por Períodos */}
        <Card className="shadow-sm">
          <CardHeader className="bg-muted/30 border-b pb-4">
            <CardTitle className="flex items-center gap-2 text-base">
              Gastos por Períodos
            </CardTitle>
          </CardHeader>
          <CardContent className="p-6 space-y-6">
            {expensesLoading ? (
              <p className="text-muted-foreground text-sm">Cargando...</p>
            ) : (
              <>
                <form onSubmit={expensesForm.handleSubmit(onExpensesSubmit)} className="space-y-4 border-b pb-6">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label className="text-sm font-semibold">Fecha de inicio</Label>
                      <Input
                        type="date"
                        {...expensesForm.register("effectiveFrom")}
                      />
                      {expensesForm.formState.errors.effectiveFrom && (
                        <span className="text-sm text-destructive">{expensesForm.formState.errors.effectiveFrom.message}</span>
                      )}
                    </div>
                    <div className="space-y-2">
                      <Label className="text-sm font-semibold">Gastos mensuales (€)</Label>
                      <div className="relative">
                        <span className="absolute left-3 top-3 text-muted-foreground font-medium">€</span>
                        <Input
                          type="number"
                          step="0.01"
                          className="pl-8"
                          placeholder="0.00"
                          {...expensesForm.register("monthlyAmount")}
                        />
                      </div>
                      {expensesForm.formState.errors.monthlyAmount && (
                        <span className="text-sm text-destructive">{expensesForm.formState.errors.monthlyAmount.message}</span>
                      )}
                    </div>
                  </div>

                  <div className="flex gap-2">
                    <Button type="submit" className="flex-1 h-10" disabled={expensesForm.formState.isSubmitting}>
                      <Plus size={16} className="mr-2" /> {editingId ? "Actualizar" : "Agregar"}
                    </Button>
                    {editingId && (
                      <Button type="button" variant="outline" className="flex-1 h-10" onClick={handleCancel}>
                        Cancelar
                      </Button>
                    )}
                  </div>
                </form>

                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">Períodos configurados</h3>
                  {expenses.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No hay períodos configurados</p>
                  ) : (
                    <div className="space-y-2">
                      {expenses.map((config) => (
                        <div key={config.id} className="flex items-center justify-between p-3 bg-muted/30 rounded-lg">
                          <div>
                            <p className="text-sm font-medium">Desde {config.effectiveFrom}</p>
                            <p className="text-sm text-muted-foreground">{config.monthlyAmount.toFixed(2)} € / mes</p>
                          </div>
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => handleEdit(config)}
                            >
                              <Edit2 size={16} />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-destructive"
                              onClick={() => handleDelete(config.id)}
                            >
                              <Trash2 size={16} />
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </Layout>
  );
}
