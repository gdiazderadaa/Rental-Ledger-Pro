import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQueryClient } from "@tanstack/react-query";
import { useCleanings, useCreateAppCleaning, useUpdateAppCleaning, useDeleteAppCleaning } from "@/hooks/use-app-api";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Select, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Dialog } from "@/components/ui";
import { formatCurrency, formatDate } from "@/lib/utils";
import { Layout } from "@/components/layout/Layout";
import { Plus, Trash2, Edit2, Sparkles, ArrowDownLeft, CalendarDays, Settings2, Check } from "lucide-react";

interface PricingConfig {
  id: number;
  year: number;
  shortStayCost: number;
  longStayCost: number;
  nightsThreshold: number;
}

async function fetchPricing(): Promise<PricingConfig[]> {
  const res = await fetch("/api/settings/pricing");
  return res.json();
}

async function savePricingYear(year: number, data: Omit<PricingConfig, "id" | "year">): Promise<PricingConfig> {
  const res = await fetch(`/api/settings/pricing/${year}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ year, ...data }),
  });
  return res.json();
}

const cleaningFormSchema = z.object({
  date: z.string().min(1, "Fecha requerida"),
  cost: z.coerce.number().min(0),
  cleanerName: z.string().optional(),
  notes: z.string().optional(),
});

const withdrawalFormSchema = z.object({
  date: z.string().min(1, "Fecha requerida"),
  amount: z.coerce.number().min(0.01, "El importe debe ser mayor que 0"),
  notes: z.string().optional(),
});

type CleaningFormData = z.infer<typeof cleaningFormSchema>;
type WithdrawalFormData = z.infer<typeof withdrawalFormSchema>;

interface Withdrawal {
  id: number;
  date: string;
  amount: number;
  notes?: string | null;
  year: number;
  month: number;
  createdAt: string;
}

function useWithdrawals(year?: number) {
  const [data, setData] = useState<Withdrawal[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const load = async () => {
    try {
      setIsLoading(true);
      const url = year ? `/api/withdrawals?year=${year}` : `/api/withdrawals`;
      const res = await fetch(url);
      setData(await res.json());
    } catch (e) {
      setError(e as Error);
    } finally {
      setIsLoading(false);
    }
  };

  useState(() => { load(); });

  return { data, isLoading, error, refetch: load };
}

export default function Cleanings() {
  const [year, setYear] = useState(new Date().getFullYear());
  const queryClient = useQueryClient();

  const { data: cleanings, isLoading: cleaningsLoading } = useCleanings(year);
  const createCleaningMut = useCreateAppCleaning();
  const updateCleaningMut = useUpdateAppCleaning();
  const deleteCleaningMut = useDeleteAppCleaning();

  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([]);
  const [withdrawalsLoading, setWithdrawalsLoading] = useState(true);

  const loadWithdrawals = async () => {
    try {
      const res = await fetch("/api/withdrawals");
      setWithdrawals(await res.json());
    } catch { /* ignore */ }
    setWithdrawalsLoading(false);
  };

  useEffect(() => { loadWithdrawals(); }, []);

  // Pricing config modal
  const [pricingOpen, setPricingOpen] = useState(false);
  const [pricingConfigs, setPricingConfigs] = useState<PricingConfig[]>([]);
  const [pricingLoading, setPricingLoading] = useState(false);
  const [editingPricingYear, setEditingPricingYear] = useState<number | null>(null);
  const [pricingEditValues, setPricingEditValues] = useState({ shortStayCost: 0, longStayCost: 0, nightsThreshold: 15 });
  const [pricingSaving, setPricingSaving] = useState(false);
  const [addingNewPricing, setAddingNewPricing] = useState(false);
  const [newPricingYear, setNewPricingYear] = useState(new Date().getFullYear() + 1);

  const openPricingModal = async () => {
    setPricingOpen(true);
    setPricingLoading(true);
    try { setPricingConfigs(await fetchPricing()); } finally { setPricingLoading(false); }
  };

  const startEditPricing = (c: PricingConfig) => {
    setEditingPricingYear(c.year);
    setPricingEditValues({ shortStayCost: c.shortStayCost, longStayCost: c.longStayCost, nightsThreshold: c.nightsThreshold });
  };

  const savePricingEdit = async (year: number) => {
    setPricingSaving(true);
    try {
      const updated = await savePricingYear(year, pricingEditValues);
      setPricingConfigs(prev => prev.map(c => c.year === year ? updated : c));
      setEditingPricingYear(null);
    } finally { setPricingSaving(false); }
  };

  const createNewPricing = async () => {
    setPricingSaving(true);
    try {
      const created = await savePricingYear(newPricingYear, pricingEditValues);
      setPricingConfigs(prev => [...prev, created].sort((a, b) => a.year - b.year));
      setAddingNewPricing(false);
      setEditingPricingYear(null);
    } finally { setPricingSaving(false); }
  };

  const [cleaningDialogOpen, setCleaningDialogOpen] = useState(false);
  const [editingCleaningId, setEditingCleaningId] = useState<number | null>(null);
  const [withdrawalDialogOpen, setWithdrawalDialogOpen] = useState(false);

  const cleaningForm = useForm<CleaningFormData>({
    resolver: zodResolver(cleaningFormSchema),
    defaultValues: { cost: 0 },
  });

  const withdrawalForm = useForm<WithdrawalFormData>({
    resolver: zodResolver(withdrawalFormSchema),
    defaultValues: { amount: 0, date: new Date().toISOString().split("T")[0] },
  });

  const totalCleaningPot = (cleanings ?? []).reduce((s, c) => s + c.cost, 0);
  const totalWithdrawn = withdrawals.reduce((s, w) => s + w.amount, 0);
  const pendingBote = Math.max(0, totalCleaningPot - totalWithdrawn);

  const openCreateCleaning = () => {
    setEditingCleaningId(null);
    cleaningForm.reset({ date: new Date().toISOString().split("T")[0], cost: 0, cleanerName: "", notes: "" });
    setCleaningDialogOpen(true);
  };

  const openEditCleaning = (c: any) => {
    setEditingCleaningId(c.id);
    cleaningForm.reset({ date: c.date, cost: c.cost, cleanerName: c.cleanerName || "", notes: c.notes || "" });
    setCleaningDialogOpen(true);
  };

  const onCleaningSubmit = (data: CleaningFormData) => {
    if (editingCleaningId) {
      updateCleaningMut.mutate({ id: editingCleaningId, data }, { onSuccess: () => setCleaningDialogOpen(false) });
    } else {
      createCleaningMut.mutate({ data }, { onSuccess: () => setCleaningDialogOpen(false) });
    }
  };

  const handleDeleteCleaning = (id: number) => {
    if (window.confirm("¿Eliminar este registro de limpieza?")) deleteCleaningMut.mutate({ id });
  };

  const openWithdrawal = () => {
    withdrawalForm.reset({ date: new Date().toISOString().split("T")[0], amount: 0, notes: "" });
    setWithdrawalDialogOpen(true);
  };

  const onWithdrawalSubmit = async (data: WithdrawalFormData) => {
    await fetch("/api/withdrawals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    setWithdrawalDialogOpen(false);
    loadWithdrawals();
  };

  const handleDeleteWithdrawal = async (id: number) => {
    if (!window.confirm("¿Eliminar esta retirada?")) return;
    await fetch(`/api/withdrawals/${id}`, { method: "DELETE" });
    loadWithdrawals();
  };

  return (
    <Layout>
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-4">
        <div>
          <h1 className="text-3xl font-display font-extrabold text-foreground">Limpiezas</h1>
          <p className="text-muted-foreground mt-1">Registro de limpiezas y retiradas del bote</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Select value={year.toString()} onChange={(e) => setYear(parseInt(e.target.value))} className="w-28">
            {[2023, 2024, 2025, 2026, 2027].map(y => <option key={y} value={y}>{y}</option>)}
          </Select>
          <Button variant="outline" onClick={openCreateCleaning} className="gap-2"><Plus size={18} /> Registrar Limpieza</Button>
          <Button variant="ghost" size="icon" onClick={openPricingModal} title="Configurar precios de limpieza" className="text-muted-foreground hover:text-foreground">
            <Settings2 size={18} />
          </Button>
        </div>
      </div>

      {/* Bote summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
        <Card className="bg-gradient-to-br from-orange-500 to-amber-500 text-white border-0 shadow-lg shadow-orange-500/20 sm:col-span-1">
          <CardContent className="p-6 flex items-center justify-between">
            <div>
              <p className="text-white/80 text-sm font-medium mb-1">Bote acumulado</p>
              <h2 className="text-3xl font-extrabold">{formatCurrency(totalCleaningPot)}</h2>
              <p className="text-white/70 text-xs mt-1">{cleanings?.length ?? 0} limpiezas</p>
            </div>
            <div className="h-12 w-12 bg-white/20 rounded-xl flex items-center justify-center"><Sparkles size={24} /></div>
          </CardContent>
        </Card>

        <Card className="hover:shadow-md transition-shadow">
          <CardContent className="p-6 flex items-center justify-between">
            <div>
              <p className="text-muted-foreground text-sm font-medium mb-1">Total retirado</p>
              <h2 className="text-3xl font-bold text-blue-600">{formatCurrency(totalWithdrawn)}</h2>
              <p className="text-muted-foreground text-xs mt-1">{withdrawals.length} retiradas</p>
            </div>
            <div className="h-12 w-12 bg-blue-50 text-blue-600 rounded-xl flex items-center justify-center"><ArrowDownLeft size={24} /></div>
          </CardContent>
        </Card>

        <Card className={`border-0 shadow-lg ${pendingBote > 0 ? "bg-gradient-to-br from-emerald-500 to-emerald-600 text-white shadow-emerald-500/20" : "bg-muted"}`}>
          <CardContent className="p-6 flex items-center justify-between">
            <div>
              <p className={`text-sm font-medium mb-1 ${pendingBote > 0 ? "text-white/80" : "text-muted-foreground"}`}>Disponible para retirar</p>
              <h2 className="text-3xl font-extrabold">{formatCurrency(pendingBote)}</h2>
            </div>
            <Button
              onClick={openWithdrawal}
              disabled={pendingBote <= 0}
              className={`gap-2 ${pendingBote > 0 ? "bg-white/20 hover:bg-white/30 text-white border-0" : ""}`}
              variant={pendingBote > 0 ? "outline" : "secondary"}
            >
              <ArrowDownLeft size={16} /> Retirar
            </Button>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {/* Cleanings list */}
        <Card className="shadow-sm border-border/60">
          <CardHeader className="pb-3 border-b">
            <CardTitle className="flex items-center gap-2 text-lg">
              <CalendarDays size={18} className="text-orange-500" />
              Limpiezas del año {year}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {cleaningsLoading ? (
              <div className="p-8 text-center text-muted-foreground text-sm">Cargando...</div>
            ) : cleanings?.length === 0 ? (
              <div className="p-10 text-center text-muted-foreground text-sm">
                <p className="mb-3">No hay limpiezas registradas para {year}.</p>
                <p className="text-xs">Las limpiezas se añaden automáticamente al crear reservas con checkout pasado (55€ &lt; 15 noches / 75€ ≥ 15 noches).</p>
              </div>
            ) : (
              <Table>
                <TableHeader className="bg-muted/30">
                  <TableRow>
                    <TableHead>Fecha</TableHead>
                    <TableHead>Reserva</TableHead>
                    <TableHead className="text-right font-bold">Coste</TableHead>
                    <TableHead className="text-right">Acciones</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {cleanings?.map((c) => (
                    <TableRow key={c.id} className="group">
                      <TableCell className="font-medium">{formatDate(c.date)}</TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {c.reservationId ? `#${c.reservationId}` : c.cleanerName || "—"}
                      </TableCell>
                      <TableCell className="text-right font-bold text-orange-600">{formatCurrency(c.cost)}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                          <Button variant="ghost" size="icon" onClick={() => openEditCleaning(c)}><Edit2 size={15} /></Button>
                          <Button variant="ghost" size="icon" className="text-destructive hover:bg-destructive/10" onClick={() => handleDeleteCleaning(c.id)}><Trash2 size={15} /></Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {(cleanings?.length ?? 0) > 0 && (
              <div className="border-t px-4 py-2 text-right text-sm text-muted-foreground">
                Total: <strong className="text-orange-600">{formatCurrency(totalCleaningPot)}</strong>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Withdrawals list */}
        <Card className="shadow-sm border-border/60">
          <CardHeader className="pb-3 border-b flex flex-row items-center justify-between">
            <CardTitle className="flex items-center gap-2 text-lg">
              <ArrowDownLeft size={18} className="text-blue-500" />
              Retiradas del bote
            </CardTitle>
            <Button size="sm" onClick={openWithdrawal} className="gap-1.5 h-8"><Plus size={15} /> Nueva Retirada</Button>
          </CardHeader>
          <CardContent className="p-0">
            {withdrawalsLoading ? (
              <div className="p-8 text-center text-muted-foreground text-sm">Cargando...</div>
            ) : withdrawals.length === 0 ? (
              <div className="p-10 text-center text-muted-foreground text-sm">
                <p className="mb-3">Aún no hay retiradas registradas.</p>
                <Button variant="outline" size="sm" onClick={openWithdrawal} className="gap-2"><ArrowDownLeft size={15} /> Registrar primera retirada</Button>
              </div>
            ) : (
              <Table>
                <TableHeader className="bg-muted/30">
                  <TableRow>
                    <TableHead>Fecha</TableHead>
                    <TableHead>Notas</TableHead>
                    <TableHead className="text-right font-bold">Importe</TableHead>
                    <TableHead className="text-right">Acciones</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {withdrawals.map((w) => (
                    <TableRow key={w.id} className="group">
                      <TableCell className="font-medium">{formatDate(w.date)}</TableCell>
                      <TableCell className="text-muted-foreground text-sm">{w.notes || "—"}</TableCell>
                      <TableCell className="text-right font-bold text-blue-600">{formatCurrency(w.amount)}</TableCell>
                      <TableCell className="text-right">
                        <div className="opacity-0 group-hover:opacity-100 transition-opacity flex justify-end">
                          <Button variant="ghost" size="icon" className="text-destructive hover:bg-destructive/10" onClick={() => handleDeleteWithdrawal(w.id)}><Trash2 size={15} /></Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {withdrawals.length > 0 && (
              <div className="border-t px-4 py-2 text-right text-sm text-muted-foreground">
                Total retirado: <strong className="text-blue-600">{formatCurrency(totalWithdrawn)}</strong>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Cleaning dialog */}
      <Dialog open={cleaningDialogOpen} onOpenChange={setCleaningDialogOpen} title={editingCleaningId ? "Editar Limpieza" : "Registrar Limpieza"}>
        <form onSubmit={cleaningForm.handleSubmit(onCleaningSubmit)} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Fecha</Label>
              <Input type="date" {...cleaningForm.register("date")} />
            </div>
            <div className="space-y-2">
              <Label>Coste (€)</Label>
              <Input type="number" step="0.01" {...cleaningForm.register("cost")} />
            </div>
          </div>
          <div className="space-y-2">
            <Label>Responsable (Opcional)</Label>
            <Input {...cleaningForm.register("cleanerName")} placeholder="Nombre de quien limpió" />
          </div>
          <div className="space-y-2">
            <Label>Notas</Label>
            <Input {...cleaningForm.register("notes")} placeholder="Detalles adicionales..." />
          </div>
          <div className="pt-4 flex justify-end gap-3">
            <Button type="button" variant="outline" onClick={() => setCleaningDialogOpen(false)}>Cancelar</Button>
            <Button type="submit" disabled={createCleaningMut.isPending || updateCleaningMut.isPending}>
              Guardar Limpieza
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Pricing config dialog */}
      <Dialog open={pricingOpen} onOpenChange={setPricingOpen} title="Precios de limpieza por año">
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            El precio se aplica automáticamente según el año del checkout de la reserva.
          </p>
          {pricingLoading ? (
            <div className="py-6 text-center text-sm text-muted-foreground">Cargando...</div>
          ) : (
            <div className="border rounded-xl overflow-hidden">
              {/* Header */}
              <div className="grid grid-cols-4 gap-2 px-4 py-2 bg-muted/40 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                <div>Año</div><div>Corta (&lt; umbral)</div><div>Larga (≥ umbral)</div><div>Umbral</div>
              </div>
              <div className="divide-y divide-border/40">
                {pricingConfigs.map((c) => (
                  <div key={c.year} className="px-4 py-3">
                    {editingPricingYear === c.year ? (
                      <div className="space-y-3">
                        <div className="grid grid-cols-4 gap-2 items-center">
                          <span className="font-bold">{c.year}</span>
                          <div className="relative">
                            <span className="absolute left-2 top-2 text-muted-foreground text-xs">€</span>
                            <Input type="number" step="0.01" className="pl-5 h-8 text-sm"
                              value={pricingEditValues.shortStayCost}
                              onChange={e => setPricingEditValues(v => ({ ...v, shortStayCost: parseFloat(e.target.value) || 0 }))} />
                          </div>
                          <div className="relative">
                            <span className="absolute left-2 top-2 text-muted-foreground text-xs">€</span>
                            <Input type="number" step="0.01" className="pl-5 h-8 text-sm"
                              value={pricingEditValues.longStayCost}
                              onChange={e => setPricingEditValues(v => ({ ...v, longStayCost: parseFloat(e.target.value) || 0 }))} />
                          </div>
                          <Input type="number" className="h-8 text-sm"
                            value={pricingEditValues.nightsThreshold}
                            onChange={e => setPricingEditValues(v => ({ ...v, nightsThreshold: parseInt(e.target.value) || 15 }))} />
                        </div>
                        <div className="flex gap-2">
                          <Button size="sm" onClick={() => savePricingEdit(c.year)} disabled={pricingSaving} className="gap-1.5 h-7 text-xs">
                            <Check size={13} /> Guardar
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => setEditingPricingYear(null)} className="h-7 text-xs">Cancelar</Button>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-4 gap-2 items-center">
                        <span className="font-bold">{c.year}</span>
                        <span className="text-sm">{formatCurrency(c.shortStayCost)}</span>
                        <span className="text-sm">{formatCurrency(c.longStayCost)}</span>
                        <div className="flex items-center gap-2">
                          <span className="text-sm text-muted-foreground">{c.nightsThreshold} noches</span>
                          <Button size="icon" variant="ghost" className="h-6 w-6 ml-auto" onClick={() => startEditPricing(c)}>
                            <Edit2 size={13} />
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}

                {/* Add new year */}
                {addingNewPricing ? (
                  <div className="px-4 py-3 bg-primary/5 space-y-3">
                    <div className="grid grid-cols-4 gap-2 items-center">
                      <Input type="number" className="h-8 text-sm" placeholder="Año"
                        value={newPricingYear}
                        onChange={e => setNewPricingYear(parseInt(e.target.value) || new Date().getFullYear())} />
                      <div className="relative">
                        <span className="absolute left-2 top-2 text-muted-foreground text-xs">€</span>
                        <Input type="number" step="0.01" className="pl-5 h-8 text-sm"
                          value={pricingEditValues.shortStayCost}
                          onChange={e => setPricingEditValues(v => ({ ...v, shortStayCost: parseFloat(e.target.value) || 0 }))} />
                      </div>
                      <div className="relative">
                        <span className="absolute left-2 top-2 text-muted-foreground text-xs">€</span>
                        <Input type="number" step="0.01" className="pl-5 h-8 text-sm"
                          value={pricingEditValues.longStayCost}
                          onChange={e => setPricingEditValues(v => ({ ...v, longStayCost: parseFloat(e.target.value) || 0 }))} />
                      </div>
                      <Input type="number" className="h-8 text-sm"
                        value={pricingEditValues.nightsThreshold}
                        onChange={e => setPricingEditValues(v => ({ ...v, nightsThreshold: parseInt(e.target.value) || 15 }))} />
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" onClick={createNewPricing} disabled={pricingSaving} className="gap-1.5 h-7 text-xs">
                        <Check size={13} /> Crear
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setAddingNewPricing(false)} className="h-7 text-xs">Cancelar</Button>
                    </div>
                  </div>
                ) : (
                  <div className="px-4 py-2">
                    <Button size="sm" variant="ghost" className="gap-1.5 h-7 text-xs text-muted-foreground w-full"
                      onClick={() => { setAddingNewPricing(true); setPricingEditValues({ shortStayCost: 55, longStayCost: 75, nightsThreshold: 15 }); }}>
                      <Plus size={13} /> Añadir año
                    </Button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </Dialog>

      {/* Withdrawal dialog */}
      <Dialog open={withdrawalDialogOpen} onOpenChange={setWithdrawalDialogOpen} title="Nueva Retirada del Bote">
        <form onSubmit={withdrawalForm.handleSubmit(onWithdrawalSubmit)} className="space-y-4">
          <div className="p-4 bg-emerald-50 dark:bg-emerald-950/30 rounded-xl border border-emerald-200 dark:border-emerald-800">
            <p className="text-sm text-emerald-800 dark:text-emerald-300 font-medium">
              Bote disponible: <span className="font-bold">{formatCurrency(pendingBote)}</span>
            </p>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Fecha de Retirada</Label>
              <Input type="date" {...withdrawalForm.register("date")} />
            </div>
            <div className="space-y-2">
              <Label>Importe (€)</Label>
              <Input type="number" step="0.01" max={pendingBote} {...withdrawalForm.register("amount")} />
              {withdrawalForm.formState.errors.amount && (
                <p className="text-xs text-destructive">{withdrawalForm.formState.errors.amount.message}</p>
              )}
            </div>
          </div>
          <div className="space-y-2">
            <Label>Notas (Opcional)</Label>
            <Input {...withdrawalForm.register("notes")} placeholder="Ej. Pago a Carmen por limpiezas de agosto" />
          </div>
          <div className="pt-4 flex justify-end gap-3">
            <Button type="button" variant="outline" onClick={() => setWithdrawalDialogOpen(false)}>Cancelar</Button>
            <Button type="submit">Registrar Retirada</Button>
          </div>
        </form>
      </Dialog>
    </Layout>
  );
}
