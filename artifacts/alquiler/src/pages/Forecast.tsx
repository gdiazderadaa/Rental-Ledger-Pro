import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useBalanceForecast } from "@/hooks/use-app-api";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Select } from "@/components/ui";
import { formatCurrency } from "@/lib/utils";
import { Layout } from "@/components/layout/Layout";
import { Wallet, ArrowRight, ShieldCheck, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";

const formSchema = z.object({
  currentBankBalance: z.coerce.number().min(0, "Debe ser mayor o igual a 0"),
  month: z.coerce.number().min(1).max(12),
  year: z.coerce.number()
});

type FormData = z.infer<typeof formSchema>;

export default function Forecast() {
  const mutation = useBalanceForecast();
  const [result, setResult] = useState<any>(null);

  const currentDate = new Date();

  const { register, handleSubmit, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      currentBankBalance: 0,
      month: currentDate.getMonth() + 1,
      year: currentDate.getFullYear()
    }
  });

  const onSubmit = (data: FormData) => {
    mutation.mutate({ data }, {
      onSuccess: (res) => {
        setResult(res);
      }
    });
  };

  const months = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];

  return (
    <Layout>
      <div className="mb-8">
        <h1 className="text-3xl font-display font-extrabold text-foreground">Previsión de Saldo</h1>
        <p className="text-muted-foreground mt-1">Calcula si habrá dinero suficiente a fin de mes</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <Card className="shadow-lg border-border/50 h-fit">
          <CardHeader className="bg-muted/30 border-b pb-4">
            <CardTitle className="flex items-center gap-2">
              <Wallet className="text-primary" /> Datos Actuales
            </CardTitle>
          </CardHeader>
          <CardContent className="p-6">
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
              <div className="space-y-2">
                <Label className="text-base">Saldo Bancario Actual (€)</Label>
                <div className="relative">
                  <span className="absolute left-3 top-3 text-muted-foreground font-medium">€</span>
                  <Input 
                    type="number" 
                    step="0.01" 
                    className="pl-8 h-14 text-lg font-bold" 
                    placeholder="0.00" 
                    {...register("currentBankBalance")} 
                  />
                </div>
                {errors.currentBankBalance && <span className="text-sm text-destructive">{errors.currentBankBalance.message}</span>}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Mes Objetivo</Label>
                  <Select {...register("month")} className="h-12">
                    {months.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Año</Label>
                  <Select {...register("year")} className="h-12">
                    {[2024, 2025, 2026].map(y => <option key={y} value={y}>{y}</option>)}
                  </Select>
                </div>
              </div>

              <Button type="submit" className="w-full h-14 text-lg gap-2 mt-4" disabled={mutation.isPending}>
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
                <div className="text-5xl font-extrabold mt-2 tracking-tight">
                  {formatCurrency(result.projectedBalance)}
                </div>
                <p className="mt-4 font-medium text-lg">
                  {result.hasSufficientFunds 
                    ? "✓ Fondos suficientes cubiertos" 
                    : `⚠️ Faltan ${formatCurrency(result.shortfall)}`}
                </p>
              </div>
              <CardContent className="p-0">
                <div className="divide-y divide-border/50 bg-background">
                  <div className="p-4 flex justify-between items-center hover:bg-muted/30 transition-colors">
                    <span className="text-muted-foreground font-medium">Saldo Inicial</span>
                    <span className="font-bold">{formatCurrency(result.currentBankBalance)}</span>
                  </div>
                  <div className="p-4 flex justify-between items-center hover:bg-muted/30 transition-colors">
                    <span className="text-muted-foreground font-medium">Ingresos Netos del Mes</span>
                    <span className="font-bold text-primary">+{formatCurrency(result.netIncomeThisMonth)}</span>
                  </div>
                  <div className="p-4 flex justify-between items-center bg-orange-50/50">
                    <span className="text-orange-700 font-medium">Bote Limpieza Pendiente</span>
                    <span className="font-bold text-orange-600">-{formatCurrency(result.pendingCleaningCosts)}</span>
                  </div>
                </div>
                <div className="p-4 bg-muted/30 text-sm text-center text-muted-foreground border-t border-border">
                  {result.details}
                </div>
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </Layout>
  );
}
