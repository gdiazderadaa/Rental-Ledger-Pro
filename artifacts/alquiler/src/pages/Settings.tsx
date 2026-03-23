import { useState, useEffect } from "react";
import { Layout } from "@/components/layout/Layout";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label } from "@/components/ui";
import { formatCurrency } from "@/lib/utils";
import { Settings2, Plus, Edit2, Check, X } from "lucide-react";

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

async function savePricing(year: number, data: Omit<PricingConfig, "id" | "year">): Promise<PricingConfig> {
  const res = await fetch(`/api/settings/pricing/${year}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ year, ...data }),
  });
  return res.json();
}

const CURRENT_YEAR = new Date().getFullYear();

export default function Settings() {
  const [configs, setConfigs] = useState<PricingConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingYear, setEditingYear] = useState<number | null>(null);
  const [editValues, setEditValues] = useState({ shortStayCost: 0, longStayCost: 0, nightsThreshold: 15 });
  const [saving, setSaving] = useState(false);
  const [addingNew, setAddingNew] = useState(false);
  const [newYear, setNewYear] = useState(CURRENT_YEAR + 1);

  const load = async () => {
    setLoading(true);
    try {
      setConfigs(await fetchPricing());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const startEdit = (c: PricingConfig) => {
    setEditingYear(c.year);
    setEditValues({ shortStayCost: c.shortStayCost, longStayCost: c.longStayCost, nightsThreshold: c.nightsThreshold });
  };

  const cancelEdit = () => setEditingYear(null);

  const saveEdit = async (year: number) => {
    setSaving(true);
    try {
      const updated = await savePricing(year, editValues);
      setConfigs(prev => prev.map(c => c.year === year ? updated : c));
      setEditingYear(null);
    } finally {
      setSaving(false);
    }
  };

  const saveNew = async () => {
    if (configs.some(c => c.year === newYear)) {
      startEdit(configs.find(c => c.year === newYear)!);
      setAddingNew(false);
      return;
    }
    setSaving(true);
    try {
      const created = await savePricing(newYear, editValues);
      setConfigs(prev => [...prev, created].sort((a, b) => a.year - b.year));
      setAddingNew(false);
      setEditingYear(null);
    } finally {
      setSaving(false);
    }
  };

  const startAddNew = () => {
    setAddingNew(true);
    setEditValues({ shortStayCost: 55, longStayCost: 75, nightsThreshold: 15 });
    setNewYear(Math.max(CURRENT_YEAR + 1, ...(configs.map(c => c.year + 1))));
    setEditingYear(null);
  };

  return (
    <Layout>
      <div className="mb-8">
        <h1 className="text-3xl font-display font-extrabold text-foreground flex items-center gap-3">
          <Settings2 size={28} className="text-primary" /> Configuración
        </h1>
        <p className="text-muted-foreground mt-1">Parámetros de la aplicación</p>
      </div>

      <Card className="shadow-sm border-border/60 max-w-2xl">
        <CardHeader className="border-b pb-4">
          <div className="flex items-center justify-between">
            <CardTitle className="text-lg">Precios de limpieza por año</CardTitle>
            <Button size="sm" variant="outline" onClick={startAddNew} className="gap-2">
              <Plus size={16} /> Añadir año
            </Button>
          </div>
          <p className="text-sm text-muted-foreground mt-1">
            El precio se aplica automáticamente al registrar limpiezas según el año del checkout.
          </p>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-8 text-center text-muted-foreground text-sm">Cargando configuración...</div>
          ) : (
            <>
              <div className="divide-y divide-border/40">
                {/* Header row */}
                <div className="grid grid-cols-4 gap-3 px-5 py-2 bg-muted/30 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                  <div>Año</div>
                  <div>Estancia corta</div>
                  <div>Estancia larga</div>
                  <div>Umbral (noches)</div>
                </div>

                {configs.map((c) => (
                  <div key={c.year} className="px-5 py-4">
                    {editingYear === c.year ? (
                      <div className="grid grid-cols-4 gap-3 items-end">
                        <div>
                          <span className="font-bold text-foreground">{c.year}</span>
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs text-muted-foreground">€ / noche corta</Label>
                          <div className="relative">
                            <span className="absolute left-2 top-2 text-muted-foreground text-sm">€</span>
                            <Input
                              type="number"
                              step="0.01"
                              className="pl-6 h-9"
                              value={editValues.shortStayCost}
                              onChange={e => setEditValues(v => ({ ...v, shortStayCost: parseFloat(e.target.value) || 0 }))}
                            />
                          </div>
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs text-muted-foreground">€ / noche larga</Label>
                          <div className="relative">
                            <span className="absolute left-2 top-2 text-muted-foreground text-sm">€</span>
                            <Input
                              type="number"
                              step="0.01"
                              className="pl-6 h-9"
                              value={editValues.longStayCost}
                              onChange={e => setEditValues(v => ({ ...v, longStayCost: parseFloat(e.target.value) || 0 }))}
                            />
                          </div>
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs text-muted-foreground">Noches mínimas</Label>
                          <Input
                            type="number"
                            className="h-9"
                            value={editValues.nightsThreshold}
                            onChange={e => setEditValues(v => ({ ...v, nightsThreshold: parseInt(e.target.value) || 15 }))}
                          />
                        </div>
                        <div className="col-span-4 flex gap-2 mt-1">
                          <Button size="sm" onClick={() => saveEdit(c.year)} disabled={saving} className="gap-1.5">
                            <Check size={15} /> Guardar
                          </Button>
                          <Button size="sm" variant="outline" onClick={cancelEdit}>
                            <X size={15} /> Cancelar
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-4 gap-3 items-center">
                        <span className="font-bold text-foreground">{c.year}</span>
                        <div>
                          <span className="font-semibold">{formatCurrency(c.shortStayCost)}</span>
                          <p className="text-xs text-muted-foreground">&lt; {c.nightsThreshold} noches</p>
                        </div>
                        <div>
                          <span className="font-semibold">{formatCurrency(c.longStayCost)}</span>
                          <p className="text-xs text-muted-foreground">≥ {c.nightsThreshold} noches</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm text-muted-foreground">{c.nightsThreshold} noches</span>
                          <Button size="icon" variant="ghost" className="h-8 w-8 ml-auto" onClick={() => startEdit(c)}>
                            <Edit2 size={15} />
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}

                {/* Add new year row */}
                {addingNew && (
                  <div className="px-5 py-4 bg-primary/5 border-t-2 border-primary/20">
                    <div className="grid grid-cols-4 gap-3 items-end">
                      <div className="space-y-1">
                        <Label className="text-xs text-muted-foreground">Año</Label>
                        <Input
                          type="number"
                          className="h-9"
                          value={newYear}
                          onChange={e => setNewYear(parseInt(e.target.value) || CURRENT_YEAR)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs text-muted-foreground">€ / noche corta</Label>
                        <div className="relative">
                          <span className="absolute left-2 top-2 text-muted-foreground text-sm">€</span>
                          <Input
                            type="number"
                            step="0.01"
                            className="pl-6 h-9"
                            value={editValues.shortStayCost}
                            onChange={e => setEditValues(v => ({ ...v, shortStayCost: parseFloat(e.target.value) || 0 }))}
                          />
                        </div>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs text-muted-foreground">€ / noche larga</Label>
                        <div className="relative">
                          <span className="absolute left-2 top-2 text-muted-foreground text-sm">€</span>
                          <Input
                            type="number"
                            step="0.01"
                            className="pl-6 h-9"
                            value={editValues.longStayCost}
                            onChange={e => setEditValues(v => ({ ...v, longStayCost: parseFloat(e.target.value) || 0 }))}
                          />
                        </div>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs text-muted-foreground">Umbral noches</Label>
                        <Input
                          type="number"
                          className="h-9"
                          value={editValues.nightsThreshold}
                          onChange={e => setEditValues(v => ({ ...v, nightsThreshold: parseInt(e.target.value) || 15 }))}
                        />
                      </div>
                      <div className="col-span-4 flex gap-2 mt-1">
                        <Button size="sm" onClick={saveNew} disabled={saving} className="gap-1.5">
                          <Check size={15} /> Crear año
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setAddingNew(false)}>
                          <X size={15} /> Cancelar
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {configs.length === 0 && !addingNew && (
                <div className="p-10 text-center text-muted-foreground text-sm">
                  <p className="mb-3">No hay precios configurados.</p>
                  <Button variant="outline" size="sm" onClick={startAddNew} className="gap-2">
                    <Plus size={15} /> Añadir primer año
                  </Button>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <div className="mt-6 max-w-2xl">
        <Card className="border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-800">
          <CardContent className="p-4 text-sm text-amber-800 dark:text-amber-300">
            <strong>¿Cómo funciona?</strong> Al registrar o importar una reserva con checkout pasado, el sistema busca la tarifa configurada para ese año. Si no existe una tarifa específica, usa la del año más cercano anterior. Al cambiar una tarifa, ejecuta una corrección automática en el servidor.
          </CardContent>
        </Card>
      </div>
    </Layout>
  );
}
