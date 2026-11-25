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
import { IntegrationSettings } from "@/components/IntegrationSettings";
import { PushNotificationSettings } from "@/components/PushNotificationSettings";

const API_BASE = ((import.meta.env as Record<string, string>).VITE_API_BASE_URL ?? "").replace(/\/$/, "");

const taxConfigSchema = z.object({
  taxType: z.enum(["irnr", "output_vat"]),
  concept: z.string().min(1, "Concepto es requerido"),
  percentage: z.coerce.number().min(0, "El porcentaje debe ser mayor o igual a 0").max(100, "El porcentaje no puede exceder 100"),
  effectiveFrom: z.string().min(1, "Fecha de inicio requerida"),
  effectiveTo: z.string().optional(),
});
type TaxConfigFormValues = z.infer<typeof taxConfigSchema>;

interface TaxConfig {
  id: number;
  taxType: "irnr" | "output_vat";
  concept: string;
  percentage: number;
  effectiveFrom: string;
  effectiveTo?: string;
}

type CommissionPlatform = "booking" | "airbnb" | "vrbo";

interface PlatformCommissionConfig {
  platform: CommissionPlatform;
  commissionPercentage: number;
  paymentFeePercentage: number;
  commissionVatPercentage: number;
}

const DEFAULT_PLATFORM_COMMISSIONS: PlatformCommissionConfig[] = [
  { platform: "booking", commissionPercentage: 15, paymentFeePercentage: 1.3, commissionVatPercentage: 21 },
  { platform: "airbnb", commissionPercentage: 15.5, paymentFeePercentage: 0, commissionVatPercentage: 0 },
  { platform: "vrbo", commissionPercentage: 12, paymentFeePercentage: 0, commissionVatPercentage: 0 },
];

export default function Settings() {
  const [taxes, setTaxes] = useState<TaxConfig[]>([]);
  const [taxesLoading, setTaxesLoading] = useState(true);
  const [editingTaxId, setEditingTaxId] = useState<number | null>(null);
  const [platformCommissions, setPlatformCommissions] = useState(DEFAULT_PLATFORM_COMMISSIONS);
  const [savingCommissionPlatform, setSavingCommissionPlatform] = useState<CommissionPlatform | null>(null);

  const taxForm = useForm<TaxConfigFormValues>({
    resolver: zodResolver(taxConfigSchema),
    defaultValues: { taxType: "irnr", concept: "IRNR", percentage: 24, effectiveFrom: "", effectiveTo: "" },
  });

  useEffect(() => {
    loadTaxes();
    loadPlatformCommissions();
  }, []);

  const loadPlatformCommissions = async () => {
    try {
      const res = await authFetch(`${API_BASE}/api/settings/platform-commissions`);
      if (!res.ok) throw new Error(`No se pudieron cargar las comisiones (${res.status})`);
      const data: PlatformCommissionConfig[] = await res.json();
      setPlatformCommissions(DEFAULT_PLATFORM_COMMISSIONS.map((defaults) => ({
        ...defaults,
        ...data.find((item) => item.platform === defaults.platform),
      })));
    } catch (err) {
      console.error(err);
    }
  };

  const updatePlatformCommission = (
    platform: CommissionPlatform,
    key: keyof Omit<PlatformCommissionConfig, "platform">,
    value: number,
  ) => {
    setPlatformCommissions((current) =>
      current.map((config) => config.platform === platform ? { ...config, [key]: value } : config),
    );
  };

  const savePlatformCommission = async (config: PlatformCommissionConfig) => {
    setSavingCommissionPlatform(config.platform);
    try {
      const res = await authFetch(`${API_BASE}/api/settings/platform-commissions/${config.platform}`, {
        method: "PUT",
        body: JSON.stringify({
          commissionPercentage: config.commissionPercentage,
          paymentFeePercentage: config.paymentFeePercentage,
          commissionVatPercentage: config.commissionVatPercentage,
        }),
      });
      if (!res.ok) {
        const error = await res.json();
        alert(error.error || "Error al guardar la comisión");
        return;
      }
      const saved: PlatformCommissionConfig = await res.json();
      setPlatformCommissions((current) =>
        current.map((item) => item.platform === saved.platform ? saved : item),
      );
    } catch (err) {
      console.error(err);
      alert("No se pudo guardar la comisión de la plataforma.");
    } finally {
      setSavingCommissionPlatform(null);
    }
  };

  const loadTaxes = async () => {
    try {
      const res = await authFetch(`${API_BASE}/api/settings/taxes`);
      if (res.ok) {
        const data = await res.json();
        setTaxes(data);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setTaxesLoading(false);
    }
  };

  const onTaxSubmit = async (values: TaxConfigFormValues) => {
    const url = editingTaxId
      ? `${API_BASE}/api/settings/taxes/${editingTaxId}`
      : `${API_BASE}/api/settings/taxes`;
    const method = editingTaxId ? "PUT" : "POST";

    try {
      const res = await authFetch(url, {
        method,
        body: JSON.stringify({ ...values, effectiveTo: values.effectiveTo || undefined }),
      });

      if (res.ok) {
        await loadTaxes();
        taxForm.reset();
        setEditingTaxId(null);
      } else {
        const error: { error?: unknown } | null = await res.json().catch(() => null);
        const message = typeof error?.error === "string"
          ? error.error
          : error?.error
            ? JSON.stringify(error.error)
            : "Error al guardar el impuesto";
        alert(message);
      }
    } catch (err) {
      console.error(err);
      alert("No se pudo guardar el impuesto. Comprueba la conexión e inténtalo de nuevo.");
    }
  };

  const handleTaxEdit = (config: TaxConfig) => {
    setEditingTaxId(config.id);
    taxForm.reset({
      taxType: config.taxType,
      concept: config.concept,
      percentage: config.percentage,
      effectiveFrom: config.effectiveFrom,
      effectiveTo: config.effectiveTo || "",
    });
  };

  const handleTaxDelete = async (id: number) => {
    if (confirm("¿Eliminar este impuesto?")) {
      const res = await authFetch(`${API_BASE}/api/settings/taxes/${id}`, {
        method: "DELETE",
      });
      if (res.ok) {
        await loadTaxes();
      }
    }
  };

  const handleTaxCancel = () => {
    setEditingTaxId(null);
    taxForm.reset();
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
        <IntegrationSettings />
        <PushNotificationSettings />
        <Card className="shadow-sm">
          <CardHeader className="bg-muted/30 border-b pb-4">
            <CardTitle className="flex items-center gap-2 text-base">Comisiones de plataformas</CardTitle>
          </CardHeader>
          <CardContent className="p-6 space-y-5">
            <p className="text-sm text-muted-foreground">
              Estas comisiones se descuentan del total pagado por el huésped para calcular automáticamente el bruto que recibes.
            </p>
            {platformCommissions.map((config) => (
              <div key={config.platform} className="space-y-4 rounded-lg border p-4">
                <h3 className="font-semibold capitalize">{config.platform}</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-2">
                    <Label>Comisión (%)</Label>
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      value={config.commissionPercentage}
                      onChange={(event) => updatePlatformCommission(config.platform, "commissionPercentage", Number(event.target.value) || 0)}
                    />
                  </div>
                  {config.platform === "booking" && (
                    <div className="space-y-2">
                      <Label>Comisión de pago (%)</Label>
                      <Input
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        value={config.paymentFeePercentage}
                        onChange={(event) => updatePlatformCommission(config.platform, "paymentFeePercentage", Number(event.target.value) || 0)}
                      />
                    </div>
                  )}
                  <div className="space-y-2">
                    <Label>IVA sobre cargos (%)</Label>
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      value={config.commissionVatPercentage}
                      onChange={(event) => updatePlatformCommission(config.platform, "commissionVatPercentage", Number(event.target.value) || 0)}
                    />
                  </div>
                </div>
                <Button
                  type="button"
                  className="w-full"
                  disabled={savingCommissionPlatform !== null}
                  onClick={() => savePlatformCommission(config)}
                >
                  {savingCommissionPlatform === config.platform ? "Guardando..." : "Guardar"}
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>

        {/* Impuestos */}
        <Card className="shadow-sm">
          <CardHeader className="bg-muted/30 border-b pb-4">
            <CardTitle className="flex items-center gap-2 text-base">
              Impuestos
            </CardTitle>
          </CardHeader>
          <CardContent className="p-6 space-y-6">
            {taxesLoading ? (
              <p className="text-muted-foreground text-sm">Cargando...</p>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">
                  Configura por separado el IRNR aplicado a reservas y el IVA repercutido. El IVA deducible se calcula con el porcentaje introducido en cada gasto.
                </p>
                <form onSubmit={taxForm.handleSubmit(onTaxSubmit)} className="space-y-4 border-b pb-6">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label className="text-sm font-semibold">Tipo de impuesto</Label>
                      <select
                        className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                        {...taxForm.register("taxType", {
                          onChange: (event) => {
                            const taxType = event.target.value as TaxConfigFormValues["taxType"];
                            taxForm.setValue("concept", taxType === "irnr" ? "IRNR" : "IVA repercutido");
                            taxForm.setValue("percentage", taxType === "irnr" ? 24 : 10);
                          },
                        })}
                      >
                        <option value="irnr">IRNR sobre reservas de plataformas</option>
                        <option value="output_vat">IVA repercutido sobre reservas de plataformas</option>
                      </select>
                    </div>
                    <div className="space-y-2">
                      <Label className="text-sm font-semibold">Concepto</Label>
                      <Input
                        placeholder="Ej: IRNR o IVA repercutido"
                        {...taxForm.register("concept")}
                      />
                      {taxForm.formState.errors.concept && (
                        <span className="text-sm text-destructive">{taxForm.formState.errors.concept.message}</span>
                      )}
                    </div>
                    <div className="space-y-2">
                      <Label className="text-sm font-semibold">Porcentaje (%)</Label>
                      <div className="relative">
                        <Input
                          type="number"
                          step="0.01"
                          placeholder="0.00"
                          {...taxForm.register("percentage")}
                        />
                        <span className="absolute right-3 top-3 text-muted-foreground font-medium">%</span>
                      </div>
                      {taxForm.formState.errors.percentage && (
                        <span className="text-sm text-destructive">{taxForm.formState.errors.percentage.message}</span>
                      )}
                    </div>
                    <div className="space-y-2">
                      <Label className="text-sm font-semibold">Fecha de inicio</Label>
                      <Input
                        type="date"
                        {...taxForm.register("effectiveFrom")}
                      />
                      {taxForm.formState.errors.effectiveFrom && (
                        <span className="text-sm text-destructive">{taxForm.formState.errors.effectiveFrom.message}</span>
                      )}
                    </div>
                    <div className="space-y-2">
                      <Label className="text-sm font-semibold">Fecha de fin (opcional)</Label>
                      <Input
                        type="date"
                        {...taxForm.register("effectiveTo")}
                      />
                    </div>
                  </div>

                  <div className="flex gap-2">
                    <Button type="submit" className="flex-1 h-10" disabled={taxForm.formState.isSubmitting}>
                      <Plus size={16} className="mr-2" /> {editingTaxId ? "Actualizar" : "Agregar"}
                    </Button>
                    {editingTaxId && (
                      <Button type="button" variant="outline" className="flex-1 h-10" onClick={handleTaxCancel}>
                        Cancelar
                      </Button>
                    )}
                  </div>
                </form>

                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">Impuestos configurados</h3>
                  {taxes.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No hay impuestos configurados. El IRNR conserva el 24 % predeterminado; el IVA repercutido no se calculará hasta configurarlo.</p>
                  ) : (
                    <div className="space-y-2">
                      {taxes.map((config) => (
                        <div key={config.id} className="flex items-center justify-between p-3 bg-muted/30 rounded-lg">
                          <div>
                            <p className="text-sm font-medium">{config.concept}</p>
                            <p className="text-sm text-muted-foreground">
                              {(config.taxType === "irnr" ? "IRNR" : "IVA repercutido")} · {config.percentage}% - Desde {config.effectiveFrom}
                              {config.effectiveTo && ` hasta ${config.effectiveTo}`}
                            </p>
                          </div>
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => handleTaxEdit(config)}
                            >
                              <Edit2 size={16} />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-destructive"
                              onClick={() => handleTaxDelete(config.id)}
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
