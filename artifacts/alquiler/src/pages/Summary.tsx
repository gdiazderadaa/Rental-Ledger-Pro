import { useState } from "react";
import { useYearSummary } from "@/hooks/use-app-api";
import { Card, CardContent, CardHeader, CardTitle, Select } from "@/components/ui";
import { formatCurrency } from "@/lib/utils";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Cell } from "recharts";
import { Layout } from "@/components/layout/Layout";
import { TrendingUp, Euro, CreditCard, PiggyBank } from "lucide-react";

export default function Summary() {
  const [year, setYear] = useState(new Date().getFullYear());
  const { data: summary, isLoading, error } = useYearSummary(year);

  const months = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
  
  const chartData = summary?.byMonth.map(m => ({
    name: months[m.month - 1],
    net: m.net,
    gross: m.gross,
    cleaning: m.cleaningCosts
  })) || [];

  return (
    <Layout>
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-4">
        <div>
          <h1 className="text-3xl font-display font-extrabold text-foreground">Resumen Financiero</h1>
          <p className="text-muted-foreground mt-1">Análisis de ingresos y gastos del año</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">Año:</span>
          <Select 
            value={year.toString()} 
            onChange={(e) => setYear(parseInt(e.target.value))}
            className="w-32 font-bold"
          >
            {[2023, 2024, 2025, 2026].map(y => (
              <option key={y} value={y}>{y}</option>
            ))}
          </Select>
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center h-64 text-muted-foreground animate-pulse">Cargando datos...</div>
      ) : error ? (
        <div className="p-6 bg-destructive/10 text-destructive rounded-xl border border-destructive/20">Error al cargar el resumen.</div>
      ) : summary ? (
        <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
          {/* KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="bg-gradient-to-br from-primary to-primary/90 text-primary-foreground shadow-lg shadow-primary/20 border-0">
              <CardContent className="p-6">
                <div className="flex justify-between items-start">
                  <div>
                    <p className="text-primary-foreground/70 font-medium text-sm">Ingreso Neto Total</p>
                    <h3 className="text-3xl font-bold mt-2">{formatCurrency(summary.totalNet)}</h3>
                  </div>
                  <div className="p-3 bg-white/10 rounded-xl"><TrendingUp size={24} /></div>
                </div>
              </CardContent>
            </Card>

            <Card className="hover:shadow-md transition-shadow">
              <CardContent className="p-6">
                <div className="flex justify-between items-start">
                  <div>
                    <p className="text-muted-foreground font-medium text-sm">Ingreso Bruto</p>
                    <h3 className="text-2xl font-bold text-foreground mt-2">{formatCurrency(summary.totalGross)}</h3>
                  </div>
                  <div className="p-3 bg-blue-50 text-blue-600 rounded-xl"><Euro size={24} /></div>
                </div>
              </CardContent>
            </Card>

            <Card className="hover:shadow-md transition-shadow">
              <CardContent className="p-6">
                <div className="flex justify-between items-start">
                  <div>
                    <p className="text-muted-foreground font-medium text-sm">Gastos Plataformas</p>
                    <h3 className="text-2xl font-bold text-destructive mt-2">{formatCurrency(summary.totalPlatformFees)}</h3>
                  </div>
                  <div className="p-3 bg-red-50 text-destructive rounded-xl"><CreditCard size={24} /></div>
                </div>
              </CardContent>
            </Card>

            <Card className="hover:shadow-md transition-shadow">
              <CardContent className="p-6">
                <div className="flex justify-between items-start">
                  <div>
                    <p className="text-muted-foreground font-medium text-sm">Gastos Limpieza</p>
                    <h3 className="text-2xl font-bold text-orange-600 mt-2">{formatCurrency(summary.totalCleaningCosts)}</h3>
                  </div>
                  <div className="p-3 bg-orange-50 text-orange-600 rounded-xl"><PiggyBank size={24} /></div>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            {/* Chart */}
            <Card className="lg:col-span-2 shadow-sm">
              <CardHeader>
                <CardTitle>Ingresos Netos por Mes</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-[350px] w-full mt-4">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                      <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#64748B', fontSize: 12 }} dy={10} />
                      <YAxis axisLine={false} tickLine={false} tick={{ fill: '#64748B', fontSize: 12 }} tickFormatter={(val) => `€${val}`} />
                      <Tooltip 
                        cursor={{ fill: '#F1F5F9' }}
                        contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)' }}
                        formatter={(value: number) => formatCurrency(value)}
                      />
                      <Bar dataKey="net" radius={[6, 6, 0, 0]}>
                        {chartData.map((entry, index) => (
                          <Cell key={`cell-${index}`} fill="var(--color-primary)" />
                        ))}
                      </Bar>
                    </BarChart>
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
                <div className="space-y-6 mt-2">
                  {Object.entries(summary.byPlatform).map(([platform, stats]) => {
                    const colors: Record<string, string> = {
                      booking: "text-booking",
                      airbnb: "text-airbnb",
                      private: "text-private"
                    };
                    const bgs: Record<string, string> = {
                      booking: "bg-booking/10",
                      airbnb: "bg-airbnb/10",
                      private: "bg-private/10"
                    };
                    return (
                      <div key={platform} className="p-4 rounded-xl border bg-card hover:shadow-md transition-shadow">
                        <div className="flex justify-between items-center mb-3">
                          <span className={cn("px-3 py-1 rounded-lg text-sm font-bold uppercase tracking-wider", bgs[platform] || "bg-gray-100", colors[platform] || "text-gray-700")}>
                            {platform}
                          </span>
                          <span className="text-sm text-muted-foreground font-medium">{stats.count} reservas</span>
                        </div>
                        <div className="space-y-1">
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Bruto:</span>
                            <span className="font-medium">{formatCurrency(stats.gross)}</span>
                          </div>
                          <div className="flex justify-between text-sm text-destructive">
                            <span>Comisión:</span>
                            <span>-{formatCurrency(stats.fees)}</span>
                          </div>
                          <div className="flex justify-between font-bold text-base border-t border-border/50 pt-1 mt-1">
                            <span>Neto:</span>
                            <span>{formatCurrency(stats.net)}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      ) : null}
    </Layout>
  );
}
