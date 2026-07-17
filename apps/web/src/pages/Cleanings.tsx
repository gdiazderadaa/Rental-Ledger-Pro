import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQueryClient } from "@tanstack/react-query";
import { useCleanings, useCreateAppCleaning, useUpdateAppCleaning, useDeleteAppCleaning } from "@/hooks/use-app-api";
import { getListCleaningsQueryKey, getGetYearSummaryQueryKey } from "@workspace/api-client-react";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Select, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Dialog } from "@/components/ui";
import { formatCurrency, formatDate } from "@/lib/utils";
import { Layout } from "@/components/layout/Layout";
import { Plus, Trash2, Edit2, Sparkles, ArrowDownLeft, CalendarDays, Settings2, Check } from "lucide-react";

const API_BASE = ((import.meta.env as Record<string, string>).VITE_API_BASE_URL ?? "").replace(/\/$/, "");
const DEFAULT_CLEANER_NAME = "Nevi";
const ALL_CLEANERS_VALUE = "__ALL__";

interface PricingConfig {
  id: number;
  effectiveFrom: string;
  shortStayCost: number;
  longStayCost: number;
  nightsThreshold: number;
}

type PricingFormValues = { effectiveFrom: string; shortStayCost: number; longStayCost: number; nightsThreshold: number };

async function fetchPricing(): Promise<PricingConfig[]> {
  const res = await fetch(`${API_BASE}/api/settings/pricing`);
  return res.json();
}

async function apiCreatePricing(data: PricingFormValues): Promise<PricingConfig> {
  const res = await fetch(`${API_BASE}/api/settings/pricing`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) { const e = await res.json(); throw new Error(e.error ?? "Error"); }
  return res.json();
}

async function apiUpdatePricing(id: number, data: PricingFormValues): Promise<PricingConfig> {
  const res = await fetch(`${API_BASE}/api/settings/pricing/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  return res.json();
}

async function apiDeletePricing(id: number): Promise<void> {
  await fetch(`${API_BASE}/api/settings/pricing/${id}`, { method: "DELETE" });
}

const cleaningFormSchema = z.object({
  date: z.string().min(1, "Fecha requerida"),
  cost: z.coerce.number().min(0),
  cleanerName: z.string().trim().min(1, "Cleaner requerido").default(DEFAULT_CLEANER_NAME),
  reservationId: z.coerce.number().nullable().optional(),
  notes: z.string().optional(),
  isCustomPrice: z.boolean().optional().default(false),
});

const withdrawalFormSchema = z.object({
  date: z.string().min(1, "Fecha requerida"),
  amount: z.coerce.number().min(0.01, "El importe debe ser mayor que 0"),
  cleanerName: z.string().trim().min(1, "Cleaner requerido").default(DEFAULT_CLEANER_NAME),
  notes: z.string().optional(),
});

type CleaningFormData = z.infer<typeof cleaningFormSchema>;
type WithdrawalFormData = z.infer<typeof withdrawalFormSchema>;

interface Withdrawal {
  id: number;
  date: string;
  amount: number;
  cleanerName: string;
  notes?: string | null;
  year: number;
  month: number;
  createdAt: string;
}


interface Reservation {
  id: number;
  guestName: string;
  platform: string;
  checkIn: string;
  checkOut: string;
}

export default function Cleanings() {
  const [year, setYear] = useState(new Date().getFullYear());
  const [cleanerFilter, setCleanerFilter] = useState(ALL_CLEANERS_VALUE);
  const queryClient = useQueryClient();

  const { data: cleanings, isLoading: cleaningsLoading } = useCleanings(year);
  const createCleaningMut = useCreateAppCleaning(year);
  const updateCleaningMut = useUpdateAppCleaning(year);
  const deleteCleaningMut = useDeleteAppCleaning(year);

  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([]);
  const [withdrawalsLoading, setWithdrawalsLoading] = useState(true);

  const loadReservations = async () => {
    try {
      const res = await fetch(`${API_BASE}/api/reservations?year=${year}`);
      setReservations(await res.json());
    } catch { /* ignore */ }
  };

  const loadWithdrawals = async () => {
    try {
      const res = await fetch(`${API_BASE}/api/withdrawals?year=${year}`);
      setWithdrawals(await res.json());
    } catch { /* ignore */ }
    setWithdrawalsLoading(false);
  };

  useEffect(() => { 
    loadReservations();
    loadWithdrawals();
    loadPricingForDefault();
  }, [year]);

  const loadPricingForDefault = async () => {
    try {
      const prices = await fetchPricing();
      setPricingList(prices);
    } catch { /* ignore */ }
  };

  // Pricing config modal
  const [pricingOpen, setPricingOpen] = useState(false);
  const [pricingList, setPricingList] = useState<PricingConfig[]>([]);
  const [pricingLoading, setPricingLoading] = useState(false);
  const [editingPricingId, setEditingPricingId] = useState<number | "new" | null>(null);
  const [pricingFormValues, setPricingFormValues] = useState<PricingFormValues>({
    effectiveFrom: "", shortStayCost: 55, longStayCost: 75, nightsThreshold: 15,
  });
  const [pricingSaving, setPricingSaving] = useState(false);
  const [pricingError, setPricingError] = useState<string | null>(null);

  const openPricingModal = async () => {
    setPricingOpen(true);
    setPricingLoading(true);
    setPricingError(null);
    setEditingPricingId(null);
    try { setPricingList(await fetchPricing()); } finally { setPricingLoading(false); }
  };

  const startEditPricing = (c: PricingConfig) => {
    setPricingError(null);
    setEditingPricingId(c.id);
    setPricingFormValues({ effectiveFrom: c.effectiveFrom, shortStayCost: c.shortStayCost, longStayCost: c.longStayCost, nightsThreshold: c.nightsThreshold });
  };

  const startNewPricing = () => {
    setPricingError(null);
    setEditingPricingId("new");
    const lastConfig = pricingList[pricingList.length - 1];
    setPricingFormValues({
      effectiveFrom: "",
      shortStayCost: lastConfig?.shortStayCost ?? 55,
      longStayCost: lastConfig?.longStayCost ?? 75,
      nightsThreshold: lastConfig?.nightsThreshold ?? 15,
    });
  };

  const savePricingEdit = async () => {
    setPricingSaving(true);
    setPricingError(null);
    try {
      if (editingPricingId === "new") {
        const created = await apiCreatePricing(pricingFormValues);
        setPricingList(prev => [...prev, created].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom)));
      } else if (editingPricingId !== null) {
        const updated = await apiUpdatePricing(editingPricingId, pricingFormValues);
        setPricingList(prev => prev.map(c => c.id === editingPricingId ? updated : c).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom)));
      }
      setEditingPricingId(null);
    } catch (e: any) {
      setPricingError(e.message);
    } finally {
      setPricingSaving(false);
    }
  };

  const deletePricing = async (id: number) => {
    if (pricingList.length <= 1) return;
    if (!window.confirm("¿Eliminar esta tarifa?")) return;
    await apiDeletePricing(id);
    setPricingList(prev => prev.filter(c => c.id !== id));
    if (editingPricingId === id) setEditingPricingId(null);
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
    defaultValues: { amount: 0, date: new Date().toISOString().split("T")[0], cleanerName: DEFAULT_CLEANER_NAME },
  });

  const normalizeCleanerName = (name?: string | null) => {
    const normalized = (name ?? "").trim();
    return normalized.length > 0 ? normalized : DEFAULT_CLEANER_NAME;
  };

  const cleanerOptions = Array.from(new Set([
    ...(cleanings ?? []).map((c) => normalizeCleanerName(c.cleanerName)),
    ...withdrawals.map((w) => normalizeCleanerName(w.cleanerName)),
  ])).sort((a, b) => a.localeCompare(b));
  const withdrawalCleanerOptions = cleanerOptions.length > 0 ? cleanerOptions : [DEFAULT_CLEANER_NAME];

  const allCleanings = cleanings ?? [];
  const totalCleaningPot = allCleanings.reduce((s, c) => s + c.cost, 0);
  const totalWithdrawn = withdrawals.reduce((s, w) => s + w.amount, 0);

  const filteredCleanings = cleanerFilter === ALL_CLEANERS_VALUE
    ? allCleanings
    : allCleanings.filter((c) => normalizeCleanerName(c.cleanerName) === cleanerFilter);
  const filteredWithdrawals = cleanerFilter === ALL_CLEANERS_VALUE
    ? withdrawals
    : withdrawals.filter((w) => normalizeCleanerName(w.cleanerName) === cleanerFilter);

  const pendingBote = Math.max(
    0,
    filteredCleanings.reduce((s, c) => s + c.cost, 0) - filteredWithdrawals.reduce((s, w) => s + w.amount, 0)
  );

  const selectedWithdrawalCleaner = normalizeCleanerName(withdrawalForm.watch("cleanerName"));
  const selectedCleanerPendingBote = Math.max(
    0,
    allCleanings
      .filter((c) => normalizeCleanerName(c.cleanerName) === selectedWithdrawalCleaner)
      .reduce((s, c) => s + c.cost, 0)
      - withdrawals
      .filter((w) => normalizeCleanerName(w.cleanerName) === selectedWithdrawalCleaner)
      .reduce((s, w) => s + w.amount, 0)
  );

  const openCreateCleaning = () => {
    setEditingCleaningId(null);
    const currentPricing = pricingList[pricingList.length - 1];
    const defaultCost = currentPricing?.shortStayCost ?? 55;
    cleaningForm.reset({ date: new Date().toISOString().split("T")[0], cost: defaultCost, cleanerName: DEFAULT_CLEANER_NAME, reservationId: null, notes: "", isCustomPrice: false });
    setCleaningDialogOpen(true);
  };

  const openEditCleaning = (c: any) => {
    setEditingCleaningId(c.id);
    cleaningForm.reset({ 
      date: c.date, 
      cost: c.cost, 
      cleanerName: normalizeCleanerName(c.cleanerName), 
      reservationId: c.reservationId || null,
      notes: c.notes || "", 
      isCustomPrice: c.isCustomPrice ?? false 
    });
    setCleaningDialogOpen(true);
  };

  const onCleaningSubmit = (data: CleaningFormData) => {
    const payload = {
      ...data,
      reservationId: data.reservationId ?? undefined,
    };

    const callbacks = {
      onSuccess: () => {
        setCleaningDialogOpen(false);
        queryClient.invalidateQueries({ queryKey: getListCleaningsQueryKey({ year }) });
        queryClient.invalidateQueries({ queryKey: getGetYearSummaryQueryKey(year ?? new Date().getFullYear()) });
      },
    };

    if (editingCleaningId) {
      updateCleaningMut.mutate({ id: editingCleaningId, ...payload }, callbacks);
    } else {
      createCleaningMut.mutate(payload, callbacks);
    }
  };

  const handleDeleteCleaning = (id: number) => {
    if (window.confirm("¿Eliminar este registro de limpieza?")) deleteCleaningMut.mutate(id);
  };

  const openWithdrawal = () => {
    const preferredCleaner = cleanerFilter === ALL_CLEANERS_VALUE ? DEFAULT_CLEANER_NAME : cleanerFilter;
    withdrawalForm.reset({ date: new Date().toISOString().split("T")[0], amount: 0, cleanerName: preferredCleaner, notes: "" });
    setWithdrawalDialogOpen(true);
  };

  const onWithdrawalSubmit = async (data: WithdrawalFormData) => {
    await fetch(`${API_BASE}/api/withdrawals`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    setWithdrawalDialogOpen(false);
    loadWithdrawals();
  };

  const handleDeleteWithdrawal = async (id: number) => {
    if (!window.confirm("¿Eliminar esta retirada?")) return;
      await fetch(`${API_BASE}/api/withdrawals/${id}`, { method: "DELETE" });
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
          <Button variant="outline" onClick={openPricingModal} className="gap-2 text-muted-foreground">
            <Settings2 size={16} /> Tarifas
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
              <div className="mb-3">
                <Select
                  value={cleanerFilter}
                  onChange={(e) => setCleanerFilter(e.target.value)}
                  className="h-8 text-xs w-48 bg-white text-slate-900 border-white/70"
                >
                  <option value={ALL_CLEANERS_VALUE}>Todos los cleaners</option>
                  {cleanerOptions.map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </Select>
              </div>
              <h2 className="text-3xl font-extrabold">{formatCurrency(pendingBote)}</h2>
              <p className={`text-xs mt-1 ${pendingBote > 0 ? "text-white/70" : "text-muted-foreground"}`}>
                {cleanerFilter === ALL_CLEANERS_VALUE ? "Vista total" : `Filtrado por ${cleanerFilter}`}
              </p>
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
                    <TableHead>Limpiadora</TableHead>
                    <TableHead className="text-right font-bold">Coste</TableHead>
                    <TableHead className="text-right">Acciones</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {cleanings?.map((c) => (
                    <TableRow key={c.id} className="group">
                      <TableCell className="font-medium">{formatDate(c.date)}</TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {c.reservationId ? `#${c.reservationId}` : "—"}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm">{normalizeCleanerName(c.cleanerName)}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-2">
                          {c.isCustomPrice && (
                            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300">Personalizado</span>
                          )}
                          <span className="font-bold text-orange-600">{formatCurrency(c.cost)}</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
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
            <Button size="sm" onClick={openWithdrawal} className="gap-1.5 h-8"><Plus size={15} /><span className="hidden sm:inline">Nueva Retirada</span></Button>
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
                    <TableHead>Retirado por</TableHead>
                    <TableHead>Notas</TableHead>
                    <TableHead className="text-right font-bold">Importe</TableHead>
                    <TableHead className="text-right">Acciones</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {withdrawals.map((w) => (
                    <TableRow key={w.id} className="group">
                      <TableCell className="font-medium">{formatDate(w.date)}</TableCell>
                      <TableCell className="text-muted-foreground text-sm">{normalizeCleanerName(w.cleanerName)}</TableCell>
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
            <Label>Reserva asociada (Opcional)</Label>
            <Select {...cleaningForm.register("reservationId")}>
              <option value="">Sin reserva</option>
              {reservations.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.guestName} ({r.platform}) - {new Date(r.checkIn).toLocaleDateString("es-ES")} a {new Date(r.checkOut).toLocaleDateString("es-ES")}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Cleaner</Label>
            <Input {...cleaningForm.register("cleanerName")} placeholder="Nombre de quien limpió" />
            {cleaningForm.formState.errors.cleanerName && (
              <p className="text-xs text-destructive">{cleaningForm.formState.errors.cleanerName.message}</p>
            )}
          </div>
          <div className="space-y-2">
            <Label>Notas</Label>
            <Input {...cleaningForm.register("notes")} placeholder="Detalles adicionales..." />
          </div>
          <label className="flex items-start gap-3 rounded-lg border border-border/60 px-3 py-2.5 cursor-pointer hover:bg-muted/30 transition-colors">
            <input
              type="checkbox"
              className="mt-0.5 accent-violet-600"
              {...cleaningForm.register("isCustomPrice")}
            />
            <div>
              <span className="text-sm font-medium">Precio personalizado</span>
              <p className="text-xs text-muted-foreground mt-0.5">El precio no se actualizará automáticamente si se cambian las tarifas del año.</p>
            </div>
          </label>
          <div className="pt-2 flex justify-end gap-3">
            <Button type="button" variant="outline" onClick={() => setCleaningDialogOpen(false)}>Cancelar</Button>
            <Button type="submit" disabled={createCleaningMut.isPending || updateCleaningMut.isPending}>
              Guardar Limpieza
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Pricing config dialog */}
      <Dialog open={pricingOpen} onOpenChange={setPricingOpen} title="Histórico de tarifas">
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Solo necesitas indicar la fecha de inicio. La fecha de fin se calcula automáticamente al añadir el siguiente período.
          </p>

          {pricingLoading ? (
            <div className="py-6 text-center text-sm text-muted-foreground">Cargando...</div>
          ) : (
            <div className="space-y-2">
              <div className="space-y-1">
                {pricingList.map((c, i) => {
                  const nextPeriod = pricingList[i + 1];
                  const isLast = i === pricingList.length - 1;
                  const endLabel = isLast ? "presente" : (() => {
                    const d = new Date(nextPeriod.effectiveFrom + "T00:00:00Z");
                    d.setUTCDate(d.getUTCDate() - 1);
                    return formatDate(d.toISOString().split("T")[0]);
                  })();

                  return (
                  <div key={c.id} className="rounded-lg border border-border/60 overflow-hidden">
                    {editingPricingId === c.id ? (
                      <div className="px-3 py-3 space-y-3 bg-muted/20">
                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <Label className="text-[10px] text-muted-foreground">Vigente desde</Label>
                            <Input type="date" className="h-8 text-sm" value={pricingFormValues.effectiveFrom}
                              onChange={e => setPricingFormValues(v => ({ ...v, effectiveFrom: e.target.value }))} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[10px] text-muted-foreground">Umbral (noches)</Label>
                            <Input type="number" className="h-8 text-sm" value={pricingFormValues.nightsThreshold}
                              onChange={e => setPricingFormValues(v => ({ ...v, nightsThreshold: parseInt(e.target.value) || 15 }))} />
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <Label className="text-[10px] text-muted-foreground">Corta (&lt; umbral) €</Label>
                            <Input type="number" step="0.01" className="h-8 text-sm" value={pricingFormValues.shortStayCost}
                              onChange={e => setPricingFormValues(v => ({ ...v, shortStayCost: parseFloat(e.target.value) || 0 }))} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[10px] text-muted-foreground">Larga (≥ umbral) €</Label>
                            <Input type="number" step="0.01" className="h-8 text-sm" value={pricingFormValues.longStayCost}
                              onChange={e => setPricingFormValues(v => ({ ...v, longStayCost: parseFloat(e.target.value) || 0 }))} />
                          </div>
                        </div>
                        {pricingError && <p className="text-xs text-destructive">{pricingError}</p>}
                        <div className="flex gap-2">
                          <Button size="sm" onClick={savePricingEdit} disabled={pricingSaving} className="gap-1.5 h-7 text-xs"><Check size={12} /> Guardar</Button>
                          <Button size="sm" variant="outline" onClick={() => setEditingPricingId(null)} className="h-7 text-xs">Cancelar</Button>
                        </div>
                      </div>
                    ) : (
                      <div className="px-3 py-2.5 group">
                        {/* Date range */}
                        <div className="flex items-center gap-1.5 mb-1.5">
                          <span className="text-sm font-medium">{formatDate(c.effectiveFrom)}</span>
                          <span className="text-muted-foreground text-xs">→</span>
                          <span className={`text-sm ${isLast ? "text-green-600 dark:text-green-400 font-medium" : "text-muted-foreground"}`}>{endLabel}</span>
                          {isLast && <span className="text-[9px] bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-400 px-1.5 py-0.5 rounded font-medium">Actual</span>}
                        </div>
                        {/* Prices + actions */}
                        <div className="flex items-center gap-4">
                          <span className="text-xs text-muted-foreground">Corta <strong className="text-foreground">{formatCurrency(c.shortStayCost)}</strong></span>
                          <span className="text-xs text-muted-foreground">Larga <strong className="text-foreground">{formatCurrency(c.longStayCost)}</strong></span>
                          <span className="text-xs text-muted-foreground">Umbral {c.nightsThreshold}n</span>
                          <div className="ml-auto flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => startEditPricing(c)}><Edit2 size={12} /></Button>
                            <Button variant="ghost" size="icon" className="h-6 w-6 text-destructive hover:bg-destructive/10 disabled:opacity-20"
                              disabled={pricingList.length <= 1} onClick={() => deletePricing(c.id)}><Trash2 size={12} /></Button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                  );
                })}

                {/* Add new period */}
                {editingPricingId === "new" ? (
                  <div className="rounded-lg border border-primary/40 bg-primary/5 px-3 py-3 space-y-3">
                    <p className="text-xs font-medium text-muted-foreground">Nueva tarifa</p>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label className="text-[10px] text-muted-foreground">Vigente desde</Label>
                        <Input type="date" className="h-8 text-sm" value={pricingFormValues.effectiveFrom}
                          onChange={e => setPricingFormValues(v => ({ ...v, effectiveFrom: e.target.value }))} />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[10px] text-muted-foreground">Umbral (noches)</Label>
                        <Input type="number" className="h-8 text-sm" value={pricingFormValues.nightsThreshold}
                          onChange={e => setPricingFormValues(v => ({ ...v, nightsThreshold: parseInt(e.target.value) || 15 }))} />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label className="text-[10px] text-muted-foreground">Corta (&lt; umbral) €</Label>
                        <Input type="number" step="0.01" className="h-8 text-sm" value={pricingFormValues.shortStayCost}
                          onChange={e => setPricingFormValues(v => ({ ...v, shortStayCost: parseFloat(e.target.value) || 0 }))} />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[10px] text-muted-foreground">Larga (≥ umbral) €</Label>
                        <Input type="number" step="0.01" className="h-8 text-sm" value={pricingFormValues.longStayCost}
                          onChange={e => setPricingFormValues(v => ({ ...v, longStayCost: parseFloat(e.target.value) || 0 }))} />
                      </div>
                    </div>
                    {pricingError && <p className="text-xs text-destructive">{pricingError}</p>}
                    <div className="flex gap-2">
                      <Button size="sm" onClick={savePricingEdit} disabled={pricingSaving} className="gap-1.5 h-7 text-xs"><Check size={12} /> Crear</Button>
                      <Button size="sm" variant="outline" onClick={() => setEditingPricingId(null)} className="h-7 text-xs">Cancelar</Button>
                    </div>
                  </div>
                ) : (
                  <Button variant="outline" size="sm" onClick={startNewPricing} className="w-full gap-2 h-8 text-xs border-dashed text-muted-foreground">
                    <Plus size={13} /> Añadir nuevo período
                  </Button>
                )}
              </div>

              <p className="text-[10px] text-muted-foreground bg-muted/30 rounded-lg px-3 py-2">
                Las limpiezas con <span className="font-medium text-violet-600">precio personalizado</span> no se ven afectadas por cambios de tarifa.
              </p>
            </div>
          )}
        </div>
      </Dialog>

      {/* Withdrawal dialog */}
      <Dialog open={withdrawalDialogOpen} onOpenChange={setWithdrawalDialogOpen} title="Nueva Retirada del Bote">
        <form onSubmit={withdrawalForm.handleSubmit(onWithdrawalSubmit)} className="space-y-4">
          <div className="p-4 bg-emerald-50 dark:bg-emerald-950/30 rounded-xl border border-emerald-200 dark:border-emerald-800">
            <p className="text-sm text-emerald-800 dark:text-emerald-300 font-medium">
              Bote disponible para {selectedWithdrawalCleaner}: <span className="font-bold">{formatCurrency(selectedCleanerPendingBote)}</span>
            </p>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Fecha de Retirada</Label>
              <Input type="date" {...withdrawalForm.register("date")} />
            </div>
            <div className="space-y-2">
              <Label>Importe (€)</Label>
              <Input type="number" step="0.01" max={selectedCleanerPendingBote} {...withdrawalForm.register("amount")} />
              {withdrawalForm.formState.errors.amount && (
                <p className="text-xs text-destructive">{withdrawalForm.formState.errors.amount.message}</p>
              )}
            </div>
          </div>
          <div className="space-y-2">
            <Label>Limpiadora</Label>
            <Select {...withdrawalForm.register("cleanerName")}>
              {withdrawalCleanerOptions.map((cleanerName) => (
                <option key={cleanerName} value={cleanerName}>{cleanerName}</option>
              ))}
            </Select>
            {withdrawalForm.formState.errors.cleanerName && (
              <p className="text-xs text-destructive">{withdrawalForm.formState.errors.cleanerName.message}</p>
            )}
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
