import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useReservations, useCreateAppReservation, useUpdateAppReservation, useDeleteAppReservation } from "@/hooks/use-app-api";
import { Button, Card, CardContent, Input, Label, Select, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Dialog, Badge } from "@/components/ui";
import { formatCurrency, formatDate } from "@/lib/utils";
import { Layout } from "@/components/layout/Layout";
import { Plus, Edit2, Trash2, CalendarRange } from "lucide-react";
import { Reservation, CreateReservationRequestPlatform } from "@workspace/api-client-react/src/generated/api.schemas";

const formSchema = z.object({
  platform: z.enum(["booking", "airbnb", "private"]),
  guestName: z.string().min(1, "Nombre es requerido"),
  checkIn: z.string().min(1, "Fecha de entrada requerida"),
  checkOut: z.string().min(1, "Fecha de salida requerida"),
  grossAmount: z.coerce.number().min(0),
  platformFee: z.coerce.number().min(0),
  cleaningCost: z.coerce.number().min(0),
  notes: z.string().optional(),
});

type FormData = z.infer<typeof formSchema>;

export default function Reservations() {
  const [year, setYear] = useState(new Date().getFullYear());
  const { data: reservations, isLoading } = useReservations(year);
  const createMut = useCreateAppReservation();
  const updateMut = useUpdateAppReservation();
  const deleteMut = useDeleteAppReservation();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);

  const { register, handleSubmit, reset, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      platform: "booking",
      grossAmount: 0,
      platformFee: 0,
      cleaningCost: 0,
    }
  });

  const openCreate = () => {
    setEditingId(null);
    reset({ platform: "booking", grossAmount: 0, platformFee: 0, cleaningCost: 0, notes: "", guestName: "", checkIn: "", checkOut: "" });
    setDialogOpen(true);
  };

  const openEdit = (res: Reservation) => {
    setEditingId(res.id);
    reset({
      platform: res.platform,
      guestName: res.guestName,
      checkIn: res.checkIn,
      checkOut: res.checkOut,
      grossAmount: res.grossAmount,
      platformFee: res.platformFee,
      cleaningCost: res.cleaningCost,
      notes: res.notes || "",
    });
    setDialogOpen(true);
  };

  const onSubmit = (data: FormData) => {
    if (editingId) {
      updateMut.mutate({ id: editingId, data }, { onSuccess: () => setDialogOpen(false) });
    } else {
      createMut.mutate({ data }, { onSuccess: () => setDialogOpen(false) });
    }
  };

  const handleDelete = (id: number) => {
    if (window.confirm("¿Seguro que deseas eliminar esta reserva?")) {
      deleteMut.mutate({ id });
    }
  };

  return (
    <Layout>
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-4">
        <div>
          <h1 className="text-3xl font-display font-extrabold text-foreground">Reservas</h1>
          <p className="text-muted-foreground mt-1">Gestiona los ingresos y estancias</p>
        </div>
        <div className="flex items-center gap-4">
          <Select value={year.toString()} onChange={(e) => setYear(parseInt(e.target.value))} className="w-32 font-bold">
            {[2023, 2024, 2025, 2026].map(y => <option key={y} value={y}>{y}</option>)}
          </Select>
          <Button onClick={openCreate} className="gap-2"><Plus size={18} /> Nueva Reserva</Button>
        </div>
      </div>

      <Card className="shadow-sm border-border/60">
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-8 text-center text-muted-foreground">Cargando reservas...</div>
          ) : reservations?.length === 0 ? (
            <div className="p-16 text-center flex flex-col items-center">
              <div className="h-16 w-16 bg-muted rounded-full flex items-center justify-center mb-4">
                <CalendarRange size={32} className="text-muted-foreground" />
              </div>
              <h3 className="text-xl font-bold">No hay reservas</h3>
              <p className="text-muted-foreground mt-2">No se encontraron reservas para el año {year}.</p>
            </div>
          ) : (
            <Table>
              <TableHeader className="bg-muted/30">
                <TableRow>
                  <TableHead>Plataforma</TableHead>
                  <TableHead>Huésped</TableHead>
                  <TableHead>Fechas</TableHead>
                  <TableHead className="text-right">Bruto</TableHead>
                  <TableHead className="text-right">Comisión</TableHead>
                  <TableHead className="text-right font-bold">Neto</TableHead>
                  <TableHead className="text-right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {reservations?.map((r) => (
                  <TableRow key={r.id} className="group">
                    <TableCell>
                      <Badge variant={r.platform as any}>{r.platform}</Badge>
                    </TableCell>
                    <TableCell className="font-medium">{r.guestName}</TableCell>
                    <TableCell>
                      <div className="text-sm">{formatDate(r.checkIn)}</div>
                      <div className="text-xs text-muted-foreground">a {formatDate(r.checkOut)} ({r.nights}n)</div>
                    </TableCell>
                    <TableCell className="text-right text-muted-foreground">{formatCurrency(r.grossAmount)}</TableCell>
                    <TableCell className="text-right text-destructive text-sm">-{formatCurrency(r.platformFee)}</TableCell>
                    <TableCell className="text-right font-bold text-primary">{formatCurrency(r.netAmount)}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                        <Button variant="ghost" size="icon" onClick={() => openEdit(r)}><Edit2 size={16} /></Button>
                        <Button variant="ghost" size="icon" className="text-destructive hover:bg-destructive/10" onClick={() => handleDelete(r.id)}><Trash2 size={16} /></Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen} title={editingId ? "Editar Reserva" : "Nueva Reserva"}>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2 col-span-2 sm:col-span-1">
              <Label>Plataforma</Label>
              <Select {...register("platform")}>
                <option value="booking">Booking</option>
                <option value="airbnb">Airbnb</option>
                <option value="private">Privado</option>
              </Select>
            </div>
            <div className="space-y-2 col-span-2 sm:col-span-1">
              <Label>Nombre del Huésped</Label>
              <Input {...register("guestName")} placeholder="Ej. John Doe" />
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

          <div className="grid grid-cols-3 gap-4 p-4 bg-muted/30 rounded-xl border border-border/50">
            <div className="space-y-2">
              <Label>Monto Bruto (€)</Label>
              <Input type="number" step="0.01" {...register("grossAmount")} />
            </div>
            <div className="space-y-2">
              <Label>Comisión Plataforma (€)</Label>
              <Input type="number" step="0.01" {...register("platformFee")} />
            </div>
            <div className="space-y-2">
              <Label>Coste Limpieza (€)</Label>
              <Input type="number" step="0.01" {...register("cleaningCost")} />
            </div>
          </div>

          <div className="space-y-2">
            <Label>Notas Adicionales</Label>
            <Input {...register("notes")} placeholder="Opcional..." />
          </div>

          <div className="pt-4 flex justify-end gap-3">
            <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancelar</Button>
            <Button type="submit" disabled={createMut.isPending || updateMut.isPending}>
              {createMut.isPending || updateMut.isPending ? "Guardando..." : "Guardar Reserva"}
            </Button>
          </div>
        </form>
      </Dialog>
    </Layout>
  );
}
