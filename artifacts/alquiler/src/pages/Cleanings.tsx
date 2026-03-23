import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useCleanings, useCreateAppCleaning, useUpdateAppCleaning, useDeleteAppCleaning, useMarkAppCleaningPaid } from "@/hooks/use-app-api";
import { Button, Card, CardContent, Input, Label, Select, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Dialog, Badge } from "@/components/ui";
import { formatCurrency, formatDate } from "@/lib/utils";
import { Layout } from "@/components/layout/Layout";
import { Plus, Edit2, Trash2, CheckCircle, Sparkles } from "lucide-react";

const formSchema = z.object({
  date: z.string().min(1, "Fecha requerida"),
  cost: z.coerce.number().min(0),
  cleanerName: z.string().optional(),
  notes: z.string().optional(),
});

type FormData = z.infer<typeof formSchema>;

export default function Cleanings() {
  const [year, setYear] = useState(new Date().getFullYear());
  const [filterPaid, setFilterPaid] = useState<string>("all");
  
  const { data: cleanings, isLoading } = useCleanings(year, filterPaid === "all" ? undefined : filterPaid === "paid");
  
  const createMut = useCreateAppCleaning();
  const updateMut = useUpdateAppCleaning();
  const deleteMut = useDeleteAppCleaning();
  const markPaidMut = useMarkAppCleaningPaid();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);

  const pendingTotal = cleanings?.filter(c => !c.paid).reduce((acc, c) => acc + c.cost, 0) || 0;

  const { register, handleSubmit, reset } = useForm<FormData>({
    resolver: zodResolver(formSchema),
    defaultValues: { cost: 0 }
  });

  const openCreate = () => {
    setEditingId(null);
    reset({ date: new Date().toISOString().split('T')[0], cost: 0, cleanerName: "", notes: "" });
    setDialogOpen(true);
  };

  const openEdit = (cleaning: any) => {
    setEditingId(cleaning.id);
    reset({
      date: cleaning.date,
      cost: cleaning.cost,
      cleanerName: cleaning.cleanerName || "",
      notes: cleaning.notes || "",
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
    if (window.confirm("¿Seguro que deseas eliminar este registro de limpieza?")) {
      deleteMut.mutate({ id });
    }
  };

  const handleMarkPaid = (id: number) => {
    if (window.confirm("¿Marcar como pagado/retirado?")) {
      markPaidMut.mutate({ id });
    }
  };

  return (
    <Layout>
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-4">
        <div>
          <h1 className="text-3xl font-display font-extrabold text-foreground">Limpiezas</h1>
          <p className="text-muted-foreground mt-1">Control de botes y pagos de limpieza</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Select value={filterPaid} onChange={(e) => setFilterPaid(e.target.value)} className="w-36">
            <option value="all">Todas</option>
            <option value="pending">Pendientes</option>
            <option value="paid">Pagadas</option>
          </Select>
          <Select value={year.toString()} onChange={(e) => setYear(parseInt(e.target.value))} className="w-28">
            {[2023, 2024, 2025, 2026].map(y => <option key={y} value={y}>{y}</option>)}
          </Select>
          <Button onClick={openCreate} className="gap-2"><Plus size={18} /> Nueva</Button>
        </div>
      </div>

      <div className="mb-6">
        <Card className="bg-gradient-to-r from-orange-500 to-amber-500 text-white border-0 shadow-lg shadow-orange-500/20">
          <CardContent className="p-6 flex justify-between items-center">
            <div>
              <p className="text-white/80 font-medium mb-1">Bote Pendiente de Limpieza</p>
              <h2 className="text-4xl font-extrabold">{formatCurrency(pendingTotal)}</h2>
              <p className="text-sm mt-2 text-white/90">Dinero que debe ser retirado/pagado a los limpiadores.</p>
            </div>
            <div className="hidden sm:flex h-16 w-16 bg-white/20 rounded-2xl items-center justify-center backdrop-blur-sm">
              <Sparkles size={32} />
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="shadow-sm border-border/60">
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-8 text-center text-muted-foreground">Cargando limpiezas...</div>
          ) : cleanings?.length === 0 ? (
            <div className="p-16 text-center text-muted-foreground">No se encontraron registros.</div>
          ) : (
            <Table>
              <TableHeader className="bg-muted/30">
                <TableRow>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Responsable</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead className="text-right font-bold">Coste</TableHead>
                  <TableHead className="text-right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {cleanings?.map((c) => (
                  <TableRow key={c.id} className="group">
                    <TableCell className="font-medium">{formatDate(c.date)}</TableCell>
                    <TableCell>{c.cleanerName || "-"}</TableCell>
                    <TableCell>
                      {c.paid ? (
                        <Badge variant="success" className="gap-1 bg-emerald-100 text-emerald-800"><CheckCircle size={12}/> Pagado</Badge>
                      ) : (
                        <Badge variant="outline" className="text-orange-600 border-orange-200 bg-orange-50">Pendiente</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right font-bold">{formatCurrency(c.cost)}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                        {!c.paid && (
                          <Button variant="outline" size="sm" className="text-emerald-600 border-emerald-200 hover:bg-emerald-50" onClick={() => handleMarkPaid(c.id)}>
                            Pagar
                          </Button>
                        )}
                        <Button variant="ghost" size="icon" onClick={() => openEdit(c)}><Edit2 size={16} /></Button>
                        <Button variant="ghost" size="icon" className="text-destructive hover:bg-destructive/10" onClick={() => handleDelete(c.id)}><Trash2 size={16} /></Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen} title={editingId ? "Editar Limpieza" : "Registrar Limpieza"}>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Fecha</Label>
              <Input type="date" {...register("date")} />
            </div>
            <div className="space-y-2">
              <Label>Coste (€)</Label>
              <Input type="number" step="0.01" {...register("cost")} />
            </div>
          </div>
          <div className="space-y-2">
            <Label>Responsable (Opcional)</Label>
            <Input {...register("cleanerName")} placeholder="Nombre de quien limpió" />
          </div>
          <div className="space-y-2">
            <Label>Notas</Label>
            <Input {...register("notes")} placeholder="Detalles adicionales..." />
          </div>
          <div className="pt-4 flex justify-end gap-3">
            <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancelar</Button>
            <Button type="submit" disabled={createMut.isPending || updateMut.isPending}>
              Guardar Limpieza
            </Button>
          </div>
        </form>
      </Dialog>
    </Layout>
  );
}
