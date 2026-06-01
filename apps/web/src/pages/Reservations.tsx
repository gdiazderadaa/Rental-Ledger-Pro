import { useState, useRef, useEffect } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQueryClient } from "@tanstack/react-query";
import { useReservations, useCreateAppReservation, useUpdateAppReservation, useDeleteAppReservation } from "@/hooks/use-app-api";
import { Button, Card, CardContent, Input, Label, Select, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Dialog, Badge } from "@/components/ui";
import { formatCurrency, formatDate } from "@/lib/utils";
import { Layout } from "@/components/layout/Layout";
import { Plus, Edit2, Trash2, CalendarRange, FileUp, CheckCircle2, AlertCircle, History, CalendarClock } from "lucide-react";
import type { Reservation } from "@workspace/api-client-react";
import { getListReservationsQueryKey, getGetYearSummaryQueryKey } from "@workspace/api-client-react";

const VAT_RATE = 0.24; // IVA aplicable al bruto ingresado
const BOOKING_COMMISSIONS_VAT_RATE = 0.21; // IVA sobre las comisiones de Booking
const BOOKING_COMMISSION_RATE = 0.15; // Comisión de Booking
const BOOKING_PAYMENT_FEE_RATE = 0.013; // Comisión de pago de Booking
const LONG_STAY_THRESHOLD = 15;
const API_BASE = ((import.meta.env as Record<string, string>).VITE_API_BASE_URL ?? "").replace(/\/$/, "");
const CLEANING_COST_SHORT = 55;
const CLEANING_COST_LONG = 75;

const formSchema = z.object({
  platform: z.enum(["booking", "airbnb", "private", "own"]),
  guestName: z.string().min(1, "Nombre es requerido"),
  checkIn: z.string().min(1, "Fecha de entrada requerida"),
  checkOut: z.string().min(1, "Fecha de salida requerida"),
  grossAmount: z.coerce.number().min(0),
  bookingGrossAmount: z.coerce.number().min(0).optional(),
  platformFee: z.coerce.number().min(0),
  cleaningCost: z.coerce.number().min(0),
  notes: z.string().optional(),
});

type FormData = z.infer<typeof formSchema> & { bookingGrossAmount?: number };

interface ImportResult {
  message: string;
  reservationsImported: number;
  reservationsSkipped: number;
  withdrawalsImported: number;
  withdrawalsSkipped: number;
  errors: string[];
}

function profit(r: Reservation) {
  return r.netAmount - r.cleaningCost;
}

function platformLabel(platform: string) {
  if (platform === "private") return "Privado";
  if (platform === "own") return "Visita Propia";
  return platform.charAt(0).toUpperCase() + platform.slice(1);
}

interface SectionTotals { gross: number; vat: number; net: number; cleaning: number; profit: number; }

function displayedGrossAmount(r: Reservation) {
  return r.platform === "booking" && r.bookingGrossAmount !== undefined ? r.bookingGrossAmount : r.grossAmount;
}

function profitPercentage(profitAmount: number, grossAmount: number) {
  if (grossAmount <= 0) return 0;
  return (profitAmount / grossAmount) * 100;
}

function ReservationsTable({
  rows, onEdit, onDelete, totals, future,
}: {
  rows: Reservation[];
  onEdit: (r: Reservation) => void;
  onDelete: (id: number) => void;
  totals: SectionTotals;
  future?: boolean;
}) {
  return (
    <>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader className="bg-muted/30">
            <TableRow>
              <TableHead>Plataforma</TableHead>
              <TableHead>Huésped</TableHead>
              <TableHead>Fechas</TableHead>
              <TableHead className="text-right">Bruto</TableHead>
              <TableHead className="text-right text-destructive/80">IVA</TableHead>
              <TableHead className="text-right">Neto</TableHead>
              <TableHead className="text-right text-orange-600">Limpieza</TableHead>
              <TableHead className="text-right font-bold">Beneficio</TableHead>
              <TableHead className="text-right">Acciones</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id} className={`group ${future ? "bg-blue-50/20 dark:bg-blue-950/10" : ""}`}>
                <TableCell>
                  <Badge variant={r.platform as any} className={r.platform === "own" ? "bg-purple-100 text-purple-700 border-purple-200" : ""}>
                    {platformLabel(r.platform)}
                  </Badge>
                </TableCell>
                <TableCell className="font-medium">{r.guestName}</TableCell>
                <TableCell>
                  <div className="text-sm">{formatDate(r.checkIn)}</div>
                  <div className="text-xs text-muted-foreground">a {formatDate(r.checkOut)} ({r.nights}n)</div>
                  {new Date(r.checkIn).getFullYear() !== new Date(r.checkOut).getFullYear() && (
                    <div className="text-xs text-violet-600 font-medium mt-0.5">
                      {new Date(r.checkIn).getFullYear()} → {new Date(r.checkOut).getFullYear()}
                    </div>
                  )}
                </TableCell>
                <TableCell className="text-right text-muted-foreground">{formatCurrency(displayedGrossAmount(r))}</TableCell>
                <TableCell className="text-right text-destructive text-sm">
                  {r.platformFee > 0 ? `-${formatCurrency(r.platformFee)}` : <span className="text-muted-foreground">—</span>}
                </TableCell>
                <TableCell className="text-right">{formatCurrency(r.netAmount)}</TableCell>
                <TableCell className="text-right text-orange-600 text-sm">
                  {r.cleaningCost > 0 ? `-${formatCurrency(r.cleaningCost)}` : <span className="text-muted-foreground">—</span>}
                </TableCell>
                <TableCell className="text-right font-bold text-primary">{formatCurrency(profit(r))} <span className="font-normal text-muted-foreground">({profitPercentage(profit(r), displayedGrossAmount(r)).toFixed(1)}%)</span></TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-1">
                    <Button variant="ghost" size="icon" onClick={() => onEdit(r)}><Edit2 size={16} /></Button>
                    <Button variant="ghost" size="icon" className="text-destructive hover:bg-destructive/10" onClick={() => onDelete(r.id)}><Trash2 size={16} /></Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="border-t bg-muted/20 px-4 py-2.5 flex flex-wrap gap-4 justify-end text-xs">
        <span className="text-muted-foreground">Bruto: <strong className="text-foreground">{formatCurrency(totals.gross)}</strong></span>
        <span className="text-muted-foreground">IVA: <strong className="text-destructive">-{formatCurrency(totals.vat)}</strong></span>
        <span className="text-muted-foreground">Neto: <strong className="text-foreground">{formatCurrency(totals.net)}</strong></span>
        <span className="text-muted-foreground">Limpieza: <strong className="text-orange-600">-{formatCurrency(totals.cleaning)}</strong></span>
        <span className="text-muted-foreground">Beneficio: <strong className={`text-sm ${future ? "text-blue-600" : "text-primary"}`}>{formatCurrency(totals.profit)}</strong> <span className="font-normal text-muted-foreground">({profitPercentage(totals.profit, totals.gross).toFixed(1)}%)</span></span>
      </div>
    </>
  );
}

export default function Reservations() {
  const [year, setYear] = useState(new Date().getFullYear());
  const { data: reservations, isLoading } = useReservations(year);
  const createMut = useCreateAppReservation(year);
  const updateMut = useUpdateAppReservation(year);
  const deleteMut = useDeleteAppReservation(year);
  const queryClient = useQueryClient();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [importResultOpen, setImportResultOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { register, handleSubmit, reset, setValue, control, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(formSchema),
    defaultValues: { platform: "booking", grossAmount: 0, platformFee: 0, cleaningCost: 0 },
  });

  const watchedPlatform = useWatch({ control, name: "platform" });
  const watchedGross = useWatch({ control, name: "grossAmount" });
  const watchedBookingGross = useWatch({ control, name: "bookingGrossAmount" });
  const watchedCheckIn = useWatch({ control, name: "checkIn" });
  const watchedCheckOut = useWatch({ control, name: "checkOut" });

  useEffect(() => {
    const bookingGross = Number(watchedBookingGross) || 0;
    if (watchedPlatform === "booking" && bookingGross > 0) {
      // 1) calcular comisiones sobre el bruto de Booking
      const paymentFee = bookingGross * BOOKING_PAYMENT_FEE_RATE;
      const bookingFee = bookingGross * BOOKING_COMMISSION_RATE;
      const vatOnFees = (paymentFee + bookingFee) * BOOKING_COMMISSIONS_VAT_RATE;
      const bookingNet = bookingGross - paymentFee - bookingFee - vatOnFees;
      setValue("grossAmount", parseFloat(bookingNet.toFixed(2)));
    }
  }, [watchedBookingGross, watchedPlatform, setValue]);

  useEffect(() => {
    const gross = Number(watchedGross) || 0;
    if (watchedPlatform === "booking" || watchedPlatform === "airbnb") {
      setValue("platformFee", parseFloat((gross * VAT_RATE).toFixed(2)));
    } else {
      setValue("platformFee", 0);
    }
  }, [watchedGross, watchedPlatform, setValue]);

  useEffect(() => {
    // Auto-calculate cleaning cost for future stays
    if (watchedCheckIn && watchedCheckOut) {
      const checkOutDate = new Date(`${watchedCheckOut}T00:00:00Z`);
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      
      // Only auto-calculate for future stays (checkout > today)
      if (checkOutDate > today) {
        const checkInDate = new Date(`${watchedCheckIn}T00:00:00Z`);
        const nights = Math.max(1, Math.round((checkOutDate.getTime() - checkInDate.getTime()) / (1000 * 60 * 60 * 24)));
        const defaultCost = nights < LONG_STAY_THRESHOLD ? CLEANING_COST_SHORT : CLEANING_COST_LONG;
        // Only update if it's a new reservation or the cost looks like a default value
        if (!editingId) {
          setValue("cleaningCost", defaultCost);
        }
      }
    }
  }, [watchedCheckIn, watchedCheckOut, editingId, setValue]);

  useEffect(() => {
    if (watchedPlatform === "own") {
      setValue("grossAmount", 0);
      setValue("platformFee", 0);
    }
  }, [watchedPlatform, setValue]);

  const openCreate = () => {
    setEditingId(null);
    setSaveError(null);
    reset({ platform: "booking", grossAmount: 0, platformFee: 0, cleaningCost: 0, notes: "", guestName: "", checkIn: "", checkOut: "", bookingGrossAmount: undefined });
    setDialogOpen(true);
  };

  const openEdit = (res: Reservation) => {
    setEditingId(res.id);
    setSaveError(null);
    reset({
      platform: res.platform,
      guestName: res.guestName,
      checkIn: res.checkIn,
      checkOut: res.checkOut,
      grossAmount: res.grossAmount,
      bookingGrossAmount: res.bookingGrossAmount,
      platformFee: res.platformFee,
      cleaningCost: res.cleaningCost,
      notes: res.notes || "",
    });
    setDialogOpen(true);
  };

  const onSubmit = (data: FormData) => {
    setSaveError(null);
    const callbacks = {
      onSuccess: () => {
        setDialogOpen(false);
        queryClient.invalidateQueries({ queryKey: getListReservationsQueryKey({ year }) });
        queryClient.invalidateQueries({ queryKey: getGetYearSummaryQueryKey(year ?? new Date().getFullYear()) });
      },
      onError: () => setSaveError("Error al guardar. Comprueba los datos e inténtalo de nuevo."),
    };
    if (editingId) {
      updateMut.mutate({ id: editingId, ...data }, callbacks);
    } else {
      createMut.mutate(data, callbacks);
    }
  };

  const handleDelete = (id: number) => {
    if (!window.confirm("¿Seguro que deseas eliminar esta reserva?")) return;

    deleteMut.mutate(id, {
      onSuccess: () => {
        queryClient.setQueryData<Reservation[]>(getListReservationsQueryKey({ year }), (current) =>
          current?.filter((reservation) => reservation.id !== id) ?? current
        );
      },
    });
  };

  const handleImportClick = () => fileInputRef.current?.click();

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    setImporting(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch(`${API_BASE}/api/import/excel`, { method: "POST", body: formData });
      const result = await res.json();
      setImportResult(result);
      setImportResultOpen(true);
      queryClient.invalidateQueries({ queryKey: getListReservationsQueryKey() });
      queryClient.invalidateQueries({ queryKey: getGetYearSummaryQueryKey(year) });
    } catch (err) {
      setImportResult({ message: "Error al importar el archivo.", reservationsImported: 0, reservationsSkipped: 0, withdrawalsImported: 0, withdrawalsSkipped: 0, errors: [String(err)] });
      setImportResultOpen(true);
    } finally {
      setImporting(false);
    }
  };

  const today = new Date().toISOString().split("T")[0];
  const pastRes = (reservations ?? []).filter(r => r.checkOut <= today);
  const futureRes = (reservations ?? []).filter(r => r.checkOut > today);

  function sectionTotals(rows: typeof pastRes) {
    const financial = rows.filter(r => r.platform !== "own");
    const totalCleaning = rows.reduce((s, r) => s + r.cleaningCost, 0);
    const totalNet = financial.reduce((s, r) => s + r.netAmount, 0);
    return {
      gross: financial.reduce((s, r) => s + displayedGrossAmount(r), 0),
      vat: financial.reduce((s, r) => s + r.platformFee, 0),
      net: totalNet,
      cleaning: totalCleaning,
      profit: totalNet - totalCleaning,
    };
  }

  const pastTotals = sectionTotals(pastRes);
  const futureTotals = sectionTotals(futureRes);

  return (
    <Layout>
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-4">
        <div>
          <h1 className="text-3xl font-display font-extrabold text-foreground">Reservas</h1>
          <p className="text-muted-foreground mt-1">Gestiona los ingresos y estancias</p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <Select value={year.toString()} onChange={(e) => setYear(parseInt(e.target.value))} className="w-32 font-bold">
            {[2023, 2024, 2025, 2026, 2027].map(y => <option key={y} value={y}>{y}</option>)}
          </Select>
          <input ref={fileInputRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleFileChange} />
          <Button variant="outline" onClick={handleImportClick} disabled={importing} className="gap-2">
            <FileUp size={18} />{importing ? "Importando..." : "Importar Excel"}
          </Button>
          <Button onClick={openCreate} className="gap-2"><Plus size={18} /> Nueva Reserva</Button>
        </div>
      </div>

      {isLoading ? (
        <Card className="shadow-sm"><CardContent className="p-8 text-center text-muted-foreground">Cargando reservas...</CardContent></Card>
      ) : (reservations ?? []).length === 0 ? (
        <Card className="shadow-sm border-border/60">
          <CardContent className="p-16 text-center flex flex-col items-center">
            <div className="h-16 w-16 bg-muted rounded-full flex items-center justify-center mb-4">
              <CalendarRange size={32} className="text-muted-foreground" />
            </div>
            <h3 className="text-xl font-bold">No hay reservas</h3>
            <p className="text-muted-foreground mt-2 mb-6">No se encontraron reservas para el año {year}.</p>
            <Button variant="outline" onClick={handleImportClick} className="gap-2">
              <FileUp size={18} /> Importar desde Excel
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          {/* Past reservations */}
          {pastRes.length > 0 && (
            <Card className="shadow-sm border-border/60">
              <div className="flex items-center gap-2 px-5 py-3 border-b bg-muted/20">
                <History size={16} className="text-muted-foreground" />
                <span className="font-semibold text-sm text-muted-foreground uppercase tracking-wide">Estancias completadas</span>
                <span className="ml-auto text-xs text-muted-foreground">{pastRes.length} reserva{pastRes.length !== 1 ? "s" : ""}</span>
              </div>
              <CardContent className="p-0">
                <ReservationsTable rows={pastRes} onEdit={openEdit} onDelete={handleDelete} totals={pastTotals} />
              </CardContent>
            </Card>
          )}

          {/* Future reservations */}
          {futureRes.length > 0 && (
            <Card className="shadow-sm border-border/60">
              <div className="flex items-center gap-2 px-5 py-3 border-b bg-blue-50/60 dark:bg-blue-950/20">
                <CalendarClock size={16} className="text-blue-600" />
                <span className="font-semibold text-sm text-blue-700 dark:text-blue-400 uppercase tracking-wide">Próximas estancias</span>
                <span className="ml-auto text-xs text-muted-foreground">{futureRes.length} reserva{futureRes.length !== 1 ? "s" : ""}</span>
              </div>
              <CardContent className="p-0">
                <ReservationsTable rows={futureRes} onEdit={openEdit} onDelete={handleDelete} totals={futureTotals} future />
              </CardContent>
            </Card>
          )}

        </div>
      )}

      {/* New/Edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen} title={editingId ? "Editar Reserva" : "Nueva Reserva"}>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2 col-span-2 sm:col-span-1">
              <Label>Plataforma</Label>
              <Select {...register("platform")}>
                <option value="booking">Booking</option>
                <option value="airbnb">Airbnb</option>
                <option value="private">Privado</option>
                <option value="own">Visita Propia</option>
              </Select>
            </div>
            <div className="space-y-2 col-span-2 sm:col-span-1">
              <Label>{watchedPlatform === "own" ? "Descripción / referencia" : "Nombre del Huésped"}</Label>
              <Input {...register("guestName")} placeholder={watchedPlatform === "own" ? "Ej. Vacaciones agosto" : "Ej. John Doe"} />
              {errors.guestName && <span className="text-xs text-destructive">{errors.guestName.message}</span>}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Check-In</Label>
              <Input type="date" {...register("checkIn")} />
            </div>
            <div className="space-y-2">
              <Label>Check-Out</Label>
              <Input type="date" {...register("checkOut")} />
            </div>
          </div>

          <div className="space-y-3 p-4 bg-muted/30 rounded-xl border border-border/50">
            {watchedPlatform === "own" ? (
              <p className="text-sm text-purple-700 bg-purple-50 rounded-lg px-3 py-2 border border-purple-200">
                Visita propia — sin ingresos de alquiler. Solo se registra el coste de limpieza.
              </p>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                {watchedPlatform === "booking" && (
                  <div className="space-y-2">
                    <Label>Bruto Booking (€)</Label>
                    <Input type="number" step="0.01" {...register("bookingGrossAmount")} />
                    <p className="text-xs text-muted-foreground">
                      Si lo rellenas, se calculará el bruto que recibes tras restar 15% de comisión, 1.3% de pago y 21% de IVA sobre las comisiones.
                    </p>
                  </div>
                )}
                <div className="space-y-2">
                  <Label>Precio Bruto (€)</Label>
                  <Input type="number" step="0.01" {...register("grossAmount")} />
                </div>
                <div className="space-y-2">
                  <Label>
                    IVA (24%) (€)
                    {(watchedPlatform === "booking" || watchedPlatform === "airbnb") && (
                      <span className="ml-2 text-xs text-muted-foreground font-normal">auto-calculado</span>
                    )}
                    {watchedPlatform === "private" && (
                      <span className="ml-2 text-xs text-muted-foreground font-normal">no aplica</span>
                    )}
                  </Label>
                  <Input
                    type="number"
                    step="0.01"
                    {...register("platformFee")}
                    readOnly={watchedPlatform === "booking" || watchedPlatform === "airbnb"}
                    className={watchedPlatform !== "private" ? "bg-muted/50 text-muted-foreground" : ""}
                  />
                </div>
              </div>
            )}
            <div className="space-y-2">
              <Label>Coste Limpieza (€)</Label>
              <Input type="number" step="0.01" {...register("cleaningCost")} />
            </div>
            {watchedPlatform !== "own" && (
              <div className="pt-1 text-xs text-muted-foreground border-t border-border/40">
                Beneficio estimado: Bruto − IVA − Limpieza
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label>Notas Adicionales</Label>
            <Input {...register("notes")} placeholder="Opcional..." />
          </div>

          {saveError && (
            <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">{saveError}</p>
          )}
          <div className="pt-2 flex justify-end gap-3">
            <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancelar</Button>
            <Button type="submit" disabled={createMut.isPending || updateMut.isPending}>
              {createMut.isPending || updateMut.isPending ? "Guardando..." : "Guardar Reserva"}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Import result dialog */}
      <Dialog open={importResultOpen} onOpenChange={setImportResultOpen} title="Resultado de la Importación">
        {importResult && (
          <div className="space-y-4">
            <div className={`flex items-start gap-3 p-4 rounded-xl ${importResult.reservationsImported > 0 ? "bg-green-50 dark:bg-green-950/30" : "bg-muted/50"}`}>
              {importResult.reservationsImported > 0
                ? <CheckCircle2 className="text-green-600 shrink-0 mt-0.5" size={20} />
                : <AlertCircle className="text-muted-foreground shrink-0 mt-0.5" size={20} />}
              <p className="text-sm font-medium">{importResult.message}</p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-lg bg-muted/40 text-center">
                <div className="text-2xl font-bold text-green-600">{importResult.reservationsImported}</div>
                <div className="text-xs text-muted-foreground mt-1">Reservas importadas</div>
              </div>
              <div className="p-3 rounded-lg bg-muted/40 text-center">
                <div className="text-2xl font-bold text-muted-foreground">{importResult.reservationsSkipped}</div>
                <div className="text-xs text-muted-foreground mt-1">Reservas omitidas</div>
              </div>
              {(importResult.withdrawalsImported > 0 || importResult.withdrawalsSkipped > 0) && (<>
                <div className="p-3 rounded-lg bg-orange-50 dark:bg-orange-950/20 text-center">
                  <div className="text-2xl font-bold text-orange-600">{importResult.withdrawalsImported}</div>
                  <div className="text-xs text-muted-foreground mt-1">Retiradas importadas</div>
                </div>
                <div className="p-3 rounded-lg bg-muted/40 text-center">
                  <div className="text-2xl font-bold text-muted-foreground">{importResult.withdrawalsSkipped}</div>
                  <div className="text-xs text-muted-foreground mt-1">Retiradas omitidas</div>
                </div>
              </>)}
            </div>
            {importResult.errors.length > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-semibold text-destructive">Errores ({importResult.errors.length}):</p>
                <div className="max-h-32 overflow-y-auto space-y-1">
                  {importResult.errors.map((err, i) => (
                    <p key={i} className="text-xs text-destructive bg-destructive/5 px-3 py-1.5 rounded">{err}</p>
                  ))}
                </div>
              </div>
            )}
            <div className="pt-2 flex justify-end">
              <Button onClick={() => setImportResultOpen(false)}>Cerrar</Button>
            </div>
          </div>
        )}
      </Dialog>
    </Layout>
  );
}
