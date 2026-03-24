import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Layout } from "@/components/layout/Layout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Settings as SettingsIcon, Save, CheckCircle2 } from "lucide-react";

const BASE_URL = import.meta.env.BASE_URL ?? "/";

const schema = z.object({
  monthlyExpenses: z.coerce.number().min(0, "Debe ser mayor o igual a 0"),
});
type FormValues = z.infer<typeof schema>;

export default function Settings() {
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(true);

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { monthlyExpenses: 670 },
  });

  useEffect(() => {
    fetch(`${BASE_URL}api/settings/app`)
      .then((r) => r.json())
      .then((data) => {
        form.reset({ monthlyExpenses: data.monthlyExpenses });
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [form]);

  const onSubmit = async (values: FormValues) => {
    const res = await fetch(`${BASE_URL}api/settings/app`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(values),
    });
    if (res.ok) {
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    }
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

      <div className="max-w-lg">
        <Card className="shadow-sm">
          <CardHeader className="bg-muted/30 border-b pb-4">
            <CardTitle className="flex items-center gap-2 text-base">
              Gastos Mensuales
            </CardTitle>
          </CardHeader>
          <CardContent className="p-6">
            {loading ? (
              <p className="text-muted-foreground text-sm">Cargando...</p>
            ) : (
              <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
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
                      {...form.register("monthlyExpenses")}
                    />
                  </div>
                  {form.formState.errors.monthlyExpenses && (
                    <span className="text-sm text-destructive">{form.formState.errors.monthlyExpenses.message}</span>
                  )}
                </div>

                <Button type="submit" className="w-full h-11 text-base font-semibold" disabled={form.formState.isSubmitting}>
                  {saved ? (
                    <span className="flex items-center gap-2 text-emerald-100">
                      <CheckCircle2 size={18} /> Guardado
                    </span>
                  ) : (
                    <span className="flex items-center gap-2">
                      <Save size={18} /> Guardar ajustes
                    </span>
                  )}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </Layout>
  );
}
