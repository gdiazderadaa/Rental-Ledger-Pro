import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Layout } from "@/components/layout/Layout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Settings as SettingsIcon, Plus, Edit2, Trash2 } from "lucide-react";
import { authFetch } from "@/lib/auth-fetch";

const API_BASE = ((import.meta.env as Record<string, string>).VITE_API_BASE_URL ?? "").replace(/\/$/, "");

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
  const [expenses, setExpenses] = useState<ExpensesConfig[]>([]);
  const [expensesLoading, setExpensesLoading] = useState(true);
  const [editingId, setEditingId] = useState<number | null>(null);

  const expensesForm = useForm<ExpensesConfigFormValues>({
    resolver: zodResolver(expensesConfigSchema),
    defaultValues: { effectiveFrom: "", monthlyAmount: 0 },
  });

  useEffect(() => {
    loadExpenses();
  }, []);

  const loadExpenses = async () => {
    try {
      const res = await authFetch(`${API_BASE}/api/settings/expenses`);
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

  const onExpensesSubmit = async (values: ExpensesConfigFormValues) => {
    const url = editingId
      ? `${API_BASE}/api/settings/expenses/${editingId}`
      : `${API_BASE}/api/settings/expenses`;
    const method = editingId ? "PUT" : "POST";

    const res = await authFetch(url, {
      method,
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
      const res = await authFetch(`${API_BASE}/api/settings/expenses/${id}`, {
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
