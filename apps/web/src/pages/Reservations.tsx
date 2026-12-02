import { useState, useRef, useEffect } from "react";
import type { ComponentPropsWithoutRef } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQueryClient } from "@tanstack/react-query";
import { useReservations, useCreateAppReservation, useUpdateAppReservation, useDeleteAppReservation } from "@/hooks/use-app-api";
import { Button, Card, CardContent, Input, Label, Select, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Dialog, Badge } from "@/components/ui";
import { formatCurrency, formatDate } from "@/lib/utils";
import { Layout } from "@/components/layout/Layout";
import { Plus, Edit2, Trash2, CalendarRange, FileUp, CheckCircle2, AlertCircle, History, CalendarClock, List, CalendarDays, ChevronDown, ChevronRight, Bath, Ban } from "lucide-react";
import type { Reservation } from "@workspace/api-client-react";
import { getListReservationsQueryKey, getGetYearSummaryQueryKey } from "@workspace/api-client-react";
import { authFetch } from "@/lib/auth-fetch";

const LONG_STAY_THRESHOLD = 15;
const OUTPUT_VAT_BOOKING_DATE = "2026-12-01";
const API_BASE = ((import.meta.env as Record<string, string>).VITE_API_BASE_URL ?? "").replace(/\/$/, "");
const CLEANING_COST_SHORT = 55;
const CLEANING_COST_LONG = 75;

interface PricingConfig {
  effectiveFrom: string;
  shortStayCost: number;
  longStayCost: number;
  nightsThreshold: number;
}

function getConfiguredCleaningCost(nights: number, checkoutDate: string, configs: PricingConfig[]) {
  const config = configs
    .filter((item) => item.effectiveFrom <= checkoutDate)
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];

  if (!config) return nights < LONG_STAY_THRESHOLD ? CLEANING_COST_SHORT : CLEANING_COST_LONG;
  return nights < config.nightsThreshold ? config.shortStayCost : config.longStayCost;
}

const formSchema = z.object({
  platform: z.enum(["booking", "airbnb", "vrbo", "private", "own"]),
  status: z.enum(["active", "cancelled"]),
  guestName: z.string().min(1, "Nombre es requerido"),
  bookingDate: z.string().min(1, "Fecha de reserva requerida"),
  checkIn: z.string().min(1, "Fecha de entrada requerida"),
  checkOut: z.string().min(1, "Fecha de salida requerida"),
  grossAmount: z.coerce.number().min(0),
  bookingGrossAmount: z.coerce.number().min(0).optional(),
  guestPaidAmount: z.preprocess(
    (value) => value === "" || value == null ? undefined : value,
    z.coerce.number().min(0).optional(),
  ),
  guestServiceFee: z.preprocess(
    (value) => value === "" || value == null ? undefined : value,
    z.coerce.number().min(0).optional(),
  ),
  platformFee: z.coerce.number().min(0),
  cleaningCost: z.coerce.number().min(0),
  guestsCount: z.coerce.number().int().min(1, "Mínimo 1 persona"),
  childrenCount: z.coerce.number().int().min(0),
  babiesCount: z.coerce.number().int().min(0),
  needsCrib: z.boolean().optional().default(false),
  needsHighChair: z.boolean().optional().default(false),
  needsBabyBath: z.boolean().optional().default(false),
  notes: z.string().optional(),
});

type FormData = z.infer<typeof formSchema>;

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

function calculateReceivedAmount(
  platform: Reservation["platform"],
  guestPaidAmount: number,
  commissionConfigs: PlatformCommissionConfig[],
  guestServiceFee = 0,
) {
  if (platform === "own") return 0;
  if (platform === "private") return guestPaidAmount;
  const serviceFee = platform === "vrbo" ? Math.max(0, guestServiceFee || 0) : 0;
  const commissionBase = Math.max(0, guestPaidAmount - serviceFee);
  const commissionTotal = calculatePlatformCommissionBreakdown(platform, commissionBase, commissionConfigs)
    .reduce((total, fee) => total + fee.amount, 0);
  return Math.round((guestPaidAmount - serviceFee - commissionTotal) * 100) / 100;
}

function calculatePlatformCommissionBreakdown(
  platform: Reservation["platform"],
  guestPaidAmount: number,
  commissionConfigs: PlatformCommissionConfig[],
) {
  if (platform === "private" || platform === "own") return [];
  const config = commissionConfigs.find((item) => item.platform === platform);
  if (!config) return [];

  const commission = guestPaidAmount * config.commissionPercentage / 100;
  const paymentFee = guestPaidAmount * config.paymentFeePercentage / 100;
  const rawCommissionVat = (commission + paymentFee) * config.commissionVatPercentage / 100;
  // Vrbo's displayed VAT on its commission is truncated to cents (e.g. 44.70 × 21% = 9.38).
  const commissionVat = platform === "vrbo"
    ? Math.floor(rawCommissionVat * 100 + 1e-8) / 100
    : Math.round(rawCommissionVat * 100) / 100;
  return [
    ...(config.commissionPercentage > 0
      ? [{
          key: "commission",
          concept: `Comisión ${platformLabel(platform)}`,
          percentage: config.commissionPercentage,
          amount: Math.round(commission * 100) / 100,
        }]
      : []),
    ...(config.paymentFeePercentage > 0
      ? [{
          key: "payment",
          concept: "Cargo de pago",
          percentage: config.paymentFeePercentage,
          amount: Math.round(paymentFee * 100) / 100,
        }]
      : []),
    ...(config.commissionVatPercentage > 0
      ? [{
          key: "commission-vat",
          concept: "IVA sobre cargos",
          percentage: config.commissionVatPercentage,
          amount: Math.round(commissionVat * 100) / 100,
        }]
      : []),
  ];
}

interface ReservationTaxConfig {
  taxType: "irnr" | "output_vat";
  concept: string;
  percentage: number;
  effectiveFrom: string;
  effectiveTo: string | null;
}

function getApplicableTaxConfig(
  taxConfigs: ReservationTaxConfig[],
  taxType: ReservationTaxConfig["taxType"],
  date?: string,
) {
  return taxConfigs
    .filter((tax) =>
      tax.taxType === taxType &&
      (!date || tax.effectiveFrom <= date) &&
      (!date || !tax.effectiveTo || tax.effectiveTo >= date),
    )
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
}

interface ImportResult {
  message: string;
  reservationsImported: number;
  reservationsSkipped: number;
  withdrawalsImported: number;
  withdrawalsSkipped: number;
  errors: string[];
}

interface ImportPreviewReservation {
  platform: Reservation["platform"];
  guestName: string;
  bookingDate: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  guestsCount: number;
  childrenCount: number;
  babiesCount: number;
  grossAmount: number;
  platformFee: number;
  netAmount: number;
  cleaningCost: number;
  year: number;
  month: number;
  source: string;
}

type ImportMappingField =
  | "guest"
  | "bookingDate"
  | "checkIn"
  | "checkOut"
  | "nights"
  | "adults"
  | "children"
  | "babies"
  | "price"
  | "cleaning";

type ImportColumnMapping = Partial<Record<ImportMappingField, string>>;

interface ImportColumnOption {
  key: string;
  label: string;
}

const IMPORT_MAPPING_FIELDS: Array<{ key: ImportMappingField; label: string }> = [
  { key: "guest", label: "Huésped" },
  { key: "bookingDate", label: "Fecha de reserva" },
  { key: "checkIn", label: "Entrada" },
  { key: "checkOut", label: "Salida" },
  { key: "nights", label: "Noches" },
  { key: "adults", label: "Adultos" },
  { key: "children", label: "Niños" },
  { key: "babies", label: "Bebés" },
  { key: "price", label: "Bruto" },
  { key: "cleaning", label: "Limpieza" },
];

interface ImportPreviewResult {
  token: string;
  message: string;
  reservationsToImport: number;
  withdrawalsToImport: number;
  reservationsSkipped: number;
  withdrawalsSkipped: number;
  errors: string[];
  reservations: ImportPreviewReservation[];
  columns: ImportColumnOption[];
  mapping: ImportColumnMapping;
  platformDefault?: Reservation["platform"];
}

async function parseApiResponse(res: Response) {
  const raw = await res.text();
  const contentType = res.headers.get("content-type") ?? "";
  const looksJson = contentType.includes("application/json") || raw.trim().startsWith("{") || raw.trim().startsWith("[");

  if (!looksJson) {
    return {
      ok: false,
      status: res.status,
      data: null as unknown,
      error: `El servidor devolvió una respuesta no válida (${res.status}).`,
    };
  }

  try {
    const data = JSON.parse(raw) as any;
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data,
        error: data?.error || data?.message || `Error HTTP ${res.status}`,
      };
    }
    return { ok: true, status: res.status, data, error: "" };
  } catch {
    return {
      ok: false,
      status: res.status,
      data: null as unknown,
      error: `No se pudo interpretar la respuesta del servidor (${res.status}).`,
    };
  }
}

function profit(r: Reservation) {
  return r.netAmount - r.cleaningCost;
}

function platformLabel(platform: string) {
  if (platform === "private") return "Privado";
  if (platform === "own") return "Visita Propia";
  return platform.charAt(0).toUpperCase() + platform.slice(1);
}

interface SectionTotals { gross: number; irnr: number; taxes: number; net: number; cleaning: number; profit: number; }

function displayedGrossAmount(r: Reservation) {
  return r.platform === "booking" && r.bookingGrossAmount !== undefined ? r.bookingGrossAmount : r.grossAmount;
}

function getGuestPaidTaxBase(guestPaid: unknown, gross: unknown) {
  if (guestPaid === "" || guestPaid == null) return Number(gross) || 0;
  return parseLocalizedNumber(guestPaid) || 0;
}

function parseLocalizedNumber(value: unknown) {
  return Number(typeof value === "string" ? value.replace(",", ".") : value);
}

function hasGuestPaidAmount(value: unknown) {
  return value !== undefined && value !== null && value !== "";
}

function getReservationTaxDate(platform: Reservation["platform"], checkIn: string, checkOut: string) {
  const date = new Date(`${platform === "booking" ? checkOut : checkIn}T00:00:00Z`);
  let businessDays = platform === "booking" ? 3 : 1;
  while (businessDays > 0) {
    date.setUTCDate(date.getUTCDate() + 1);
    const day = date.getUTCDay();
    if (day !== 0 && day !== 6) businessDays--;
  }
  return date.toISOString().slice(0, 10);
}

function profitPercentage(profitAmount: number, grossAmount: number) {
  if (grossAmount <= 0) return 0;
  return (profitAmount / grossAmount) * 100;
}

type SvgIconProps = ComponentPropsWithoutRef<"svg">;

function CribIcon(props: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M5 6v11" />
      <path d="M19 6v11" />
      <path d="M5 9h14" />
      <path d="M5 12h14" />
      <path d="M5 15h14" />
      <path d="M4 17h16" />
      <path d="M7 17v2" />
      <path d="M17 17v2" />
    </svg>
  );
}

function HighChairIcon(props: SvgIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M8 5h8v6H8z" />
      <path d="M6 11h12" />
      <path d="M10 11l-2 8" />
      <path d="M14 11l2 8" />
      <path d="M9 15h6" />
    </svg>
  );
}

function ReservationsTable({
  rows, onEdit, onDelete, onCancel, totals, future,
}: {
  rows: Reservation[];
  onEdit: (r: Reservation) => void;
  onDelete: (id: number) => void;
  onCancel: (r: Reservation) => void;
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
              <TableHead>Estado</TableHead>
              <TableHead>Fechas</TableHead>
              <TableHead className="text-right">Pagado huésped</TableHead>
              <TableHead className="text-right">Bruto</TableHead>
              <TableHead className="text-right text-destructive/80">IRNR</TableHead>
              <TableHead className="text-right">Impuestos</TableHead>
              <TableHead className="text-right">Neto</TableHead>
              <TableHead className="text-right text-orange-600">Limpieza</TableHead>
              <TableHead className="text-right font-bold">Beneficio</TableHead>
              <TableHead className="text-right">Acciones</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id} className={`group ${r.status === "cancelled" ? "opacity-70" : future ? "bg-blue-50/20 dark:bg-blue-950/10" : ""}`}>
                <TableCell>
                  <Badge variant={r.platform as any} className={r.platform === "own" ? "bg-purple-100 text-purple-700 border-purple-200" : ""}>
                    {platformLabel(r.platform)}
                  </Badge>
                </TableCell>
                <TableCell>
                  <div className="font-medium">{r.guestName}</div>
                  <div className="text-xs text-muted-foreground mt-0.5">
                    {`${Math.max(0, (r.guestsCount ?? 1) - (r.childrenCount ?? 0) - (r.babiesCount ?? 0))}/${r.childrenCount ?? 0}/${r.babiesCount ?? 0}`}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge variant={r.status === "cancelled" ? "destructive" : "default"}>
                    {r.status === "cancelled" ? "Cancelada" : "Activa"}
                  </Badge>
                </TableCell>
                <TableCell>
                  <div className="text-sm">{formatDate(r.checkIn)}</div>
                  <div className="text-xs text-muted-foreground">a {formatDate(r.checkOut)} ({r.nights}n)</div>
                  <div className="text-xs text-muted-foreground">Reservada: {formatDate(r.bookingDate)}</div>
                  {new Date(r.checkIn).getFullYear() !== new Date(r.checkOut).getFullYear() && (
                    <div className="text-xs text-violet-600 font-medium mt-0.5">
                      {new Date(r.checkIn).getFullYear()} → {new Date(r.checkOut).getFullYear()}
                    </div>
                  )}
                </TableCell>
                <TableCell className="text-right text-muted-foreground">
                  {r.guestPaidAmount !== undefined ? formatCurrency(r.guestPaidAmount) : <span className="text-muted-foreground">—</span>}
                </TableCell>
                <TableCell className="text-right text-muted-foreground">{formatCurrency(displayedGrossAmount(r))}</TableCell>
                <TableCell className="text-right text-destructive text-sm">
                  {(r.irnrAmount ?? r.platformFee) > 0 ? `-${formatCurrency(r.irnrAmount ?? r.platformFee)}` : <span className="text-muted-foreground">—</span>}
                </TableCell>
                <TableCell className="text-right text-destructive text-sm">
                  {r.taxesAmount ? `-${formatCurrency(r.taxesAmount)}` : <span className="text-muted-foreground">—</span>}
                </TableCell>
                <TableCell className="text-right">{formatCurrency(r.netAmount)}</TableCell>
                <TableCell className="text-right text-orange-600 text-sm">
                  {r.cleaningCost > 0 ? `-${formatCurrency(r.cleaningCost)}` : <span className="text-muted-foreground">—</span>}
                </TableCell>
                <TableCell className="text-right font-bold text-primary">{formatCurrency(profit(r))} <span className="font-normal text-muted-foreground">({profitPercentage(profit(r), displayedGrossAmount(r)).toFixed(1)}%)</span></TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-1">
                    {r.status === "active" && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="text-destructive hover:bg-destructive/10"
                        aria-label={`Cancelar reserva de ${r.guestName}`}
                        title="Cancelar reserva"
                        onClick={() => onCancel(r)}
                      >
                        <Ban size={16} />
                      </Button>
                    )}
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
        <span className="text-muted-foreground">IRNR: <strong className="text-destructive">-{formatCurrency(totals.irnr)}</strong></span>
        <span className="text-muted-foreground">Impuestos: <strong className="text-destructive">-{formatCurrency(totals.taxes)}</strong></span>
        <span className="text-muted-foreground">Neto: <strong className="text-foreground">{formatCurrency(totals.net)}</strong></span>
        <span className="text-muted-foreground">Limpieza: <strong className="text-orange-600">-{formatCurrency(totals.cleaning)}</strong></span>
        <span className="text-muted-foreground">Beneficio: <strong className={`text-sm ${future ? "text-blue-600" : "text-primary"}`}>{formatCurrency(totals.profit)}</strong> <span className="font-normal text-muted-foreground">({profitPercentage(totals.profit, totals.gross).toFixed(1)}%)</span></span>
      </div>
    </>
  );
}

function monthStartISO(year: number, month: number) {
  return `${year}-${String(month + 1).padStart(2, "0")}-01`;
}

function monthEndISO(year: number, month: number) {
  return new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
}

function daysInMonth(year: number, month: number) {
  return new Date(year, month + 1, 0).getDate();
}

function toISODateUTC(d: Date) {
  return d.toISOString().slice(0, 10);
}

function dayISO(year: number, month: number, day: number) {
  return toISODateUTC(new Date(Date.UTC(year, month, day)));
}

function maxISODate(a: string, b: string) {
  return a > b ? a : b;
}

function minISODate(a: string, b: string) {
  return a < b ? a : b;
}

function weekdayOffsetMonday(year: number, month: number) {
  const sundayBased = new Date(Date.UTC(year, month, 1)).getUTCDay();
  return (sundayBased + 6) % 7;
}

function intersectsMonth(r: Reservation, year: number, month: number) {
  const start = monthStartISO(year, month);
  const end = monthEndISO(year, month);
  return r.checkIn <= end && r.checkOut >= start;
}

function ReservationCalendar({
  year,
  reservations,
  onEdit,
}: {
  year: number;
  reservations: Reservation[];
  onEdit: (r: Reservation) => void;
}) {
  const months = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
  const weekdays = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
  const today = new Date().toISOString().slice(0, 10);
  const monthRefs = useRef<(HTMLDivElement | null)[]>([]);
  const dayCellHeight = 86;

  const platformBarColorClass = (platform: Reservation["platform"]) => {
    if (platform === "booking") return "bg-booking";
    if (platform === "airbnb") return "bg-airbnb";
    if (platform === "vrbo") return "bg-vrbo";
    if (platform === "private") return "bg-private";
    return "bg-purple-500";
  };

  const platformLegendLabel = (platform: Reservation["platform"]) => {
    if (platform === "booking") return "Booking";
    if (platform === "airbnb") return "Airbnb";
    if (platform === "vrbo") return "Vrbo";
    if (platform === "private") return "Privado";
    return "Visita Propia";
  };

  const reservationBadgeText = (r: Reservation) => {
    const extras: string[] = [];
    if (r.needsCrib) extras.push("Cuna");
    if (r.needsHighChair) extras.push("Trona");
    if (r.needsBabyBath) extras.push("Bañera bebé");
    let guestsPrefix = "";
    if (typeof r.guestsCount === "number" && Number.isFinite(r.guestsCount) && r.guestsCount > 0) {
      guestsPrefix = `(${r.guestsCount})`;
    }
    const extrasPrefix = extras.join(" + ");
    const prefixParts = [guestsPrefix, extrasPrefix].filter(Boolean);
    const prefix = prefixParts.length > 0 ? `${prefixParts.join(" · ")} · ` : "";
    return `${prefix}${r.guestName}`;
  };

  const reservationBadgeMeta = (r: Reservation) => {
    const extras: Array<{ key: "crib" | "chair" | "bath"; label: string }> = [];
    if (r.needsCrib) extras.push({ key: "crib", label: "Cuna" });
    if (r.needsHighChair) extras.push({ key: "chair", label: "Trona" });
    if (r.needsBabyBath) extras.push({ key: "bath", label: "Bañera bebé" });
    const guestsText = typeof r.guestsCount === "number" && Number.isFinite(r.guestsCount) && r.guestsCount > 0
      ? `(${r.guestsCount})`
      : "";
    return { extras, guestsText };
  };

  useEffect(() => {
    const targetMonth = year === new Date().getFullYear() ? new Date().getMonth() : 0;
    const target = monthRefs.current[targetMonth];
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [year]);

  return (
    <div className="space-y-6">
      <Card className="shadow-sm border-border/60">
        <CardContent className="p-4 flex flex-wrap items-center gap-4 text-xs">
          {(["booking", "airbnb", "vrbo", "private", "own"] as const).map((platform) => (
            <div key={platform} className="inline-flex items-center gap-2">
              <span className={`inline-block h-2.5 w-2.5 rounded-full ${platformBarColorClass(platform)}`} />
              <span className="text-muted-foreground">{platformLegendLabel(platform)}</span>
            </div>
          ))}
          <div className="inline-flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-muted-foreground/50" />
            <span className="text-muted-foreground">Estancia completada (difuminada)</span>
          </div>
          <span className="text-muted-foreground">Pulsa sobre una estancia para editarla.</span>
        </CardContent>
      </Card>

      {months.map((monthName, monthIndex) => {
        const monthReservations = reservations
          .filter((r) => r.status === "active" && intersectsMonth(r, year, monthIndex))
          .sort((a, b) => a.checkIn.localeCompare(b.checkIn) || a.id - b.id);

        const monthDays = daysInMonth(year, monthIndex);
        const leadingEmpty = weekdayOffsetMonday(year, monthIndex);
        const monthStart = monthStartISO(year, monthIndex);
        const monthEnd = monthEndISO(year, monthIndex);
        const weekCount = Math.ceil((leadingEmpty + monthDays) / 7);
        const cells = Array.from({ length: leadingEmpty + monthDays }, (_, i) => {
          if (i < leadingEmpty) return null;
          const day = i - leadingEmpty + 1;
          return {
            day,
            dateISO: dayISO(year, monthIndex, day),
          };
        });

        type WeekSegment = {
          key: string;
          reservation: Reservation;
          week: number;
          startCol: number;
          endCol: number;
          hasCheckinHalf: boolean;
          hasCheckoutHalf: boolean;
          lane: number;
        };

        const weekSegments: WeekSegment[] = [];

        for (const r of monthReservations) {
          const visibleStart = maxISODate(r.checkIn, monthStart);
          const visibleEnd = minISODate(r.checkOut, monthEnd);
          const startDay = Number(visibleStart.slice(8, 10));
          const endDay = Number(visibleEnd.slice(8, 10));
          const startIndex = leadingEmpty + startDay - 1;
          const endIndex = leadingEmpty + endDay - 1;
          const startWeek = Math.floor(startIndex / 7);
          const endWeek = Math.floor(endIndex / 7);

          for (let week = startWeek; week <= endWeek; week++) {
            const rowStart = week * 7;
            const rowEnd = rowStart + 6;
            const segStart = Math.max(startIndex, rowStart);
            const segEnd = Math.min(endIndex, rowEnd);
            const startCol = segStart % 7;
            const endCol = segEnd % 7;
            const hasCheckinHalf = week === startWeek && r.checkIn >= monthStart && r.checkIn <= monthEnd;
            const hasCheckoutHalf = week === endWeek && r.checkOut >= monthStart && r.checkOut <= monthEnd;

            weekSegments.push({
              key: `${r.id}-${week}`,
              reservation: r,
              week,
              startCol,
              endCol,
              hasCheckinHalf,
              hasCheckoutHalf,
              lane: 0,
            });
          }
        }

        // Assign non-overlapping lanes per week (Airbnb-style stacked bars)
        for (let w = 0; w < weekCount; w++) {
          const segments = weekSegments
            .filter((s) => s.week === w)
            .sort((a, b) => a.startCol - b.startCol || a.endCol - b.endCol);
          const laneEndCols: number[] = [];

          for (const seg of segments) {
            let lane = 0;
            while (lane < laneEndCols.length && seg.startCol <= laneEndCols[lane]) {
              lane++;
            }
            seg.lane = lane;
            laneEndCols[lane] = seg.endCol;
          }
        }

        const labelSegmentKeyByReservationId = new Map<number, string>();
        for (const reservation of monthReservations) {
          const reservationSegments = weekSegments
            .filter((segment) => segment.reservation.id === reservation.id)
            .sort((a, b) => a.week - b.week || a.startCol - b.startCol);

          const preferredSegment = reservationSegments.find((segment) => {
            const segmentWidthCells = segment.endCol - segment.startCol + 1;
            const widthAdjust = (segment.hasCheckinHalf ? 0.5 : 0) + (segment.hasCheckoutHalf ? 0.5 : 0);
            return (segmentWidthCells - widthAdjust) >= 1;
          });

          const labelSegment = preferredSegment ?? reservationSegments[0];
          if (labelSegment) {
            labelSegmentKeyByReservationId.set(reservation.id, labelSegment.key);
          }
        }

        // Conteo mensual de días con salida y entrada el mismo día (turnover).
        const turnoverDateToOverlapPairs = new Map<string, number>();
        let monthlyTurnoverPairs = 0;
        for (let day = 1; day <= monthDays; day++) {
          const dateISO = dayISO(year, monthIndex, day);
          const checkIns = monthReservations.filter((r) => r.checkIn === dateISO).length;
          const checkOuts = monthReservations.filter((r) => r.checkOut === dateISO).length;

          if (checkIns > 0 && checkOuts > 0) {
            const overlapPairs = Math.min(checkIns, checkOuts);
            monthlyTurnoverPairs += overlapPairs;
            turnoverDateToOverlapPairs.set(dateISO, overlapPairs);
          }
        }
        const laneHeight = 28;
        const barsTopOffset = 22;
        const monthGridHeight = weekCount * dayCellHeight;

        return (
          <div key={monthName} ref={(el) => { monthRefs.current[monthIndex] = el; }}>
          <Card className="shadow-sm border-border/60">
            <div className="px-5 py-3 border-b bg-muted/20 flex items-center justify-between">
              <div className="font-semibold">{monthName} {year}</div>
              <div className="text-xs text-muted-foreground">{monthReservations.length} reserva{monthReservations.length !== 1 ? "s" : ""}</div>
            </div>
            <CardContent className="p-4">
              <div className="grid grid-cols-7 gap-1 mb-2">
                {weekdays.map((w) => (
                  <div key={w} className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide px-1 py-1">
                    {w}
                  </div>
                ))}
              </div>

              <div className="relative" style={{ height: `${monthGridHeight}px` }}>
              <div className="grid grid-cols-7 gap-1 h-full">
                {cells.map((cell, idx) => {
                  if (!cell) return <div key={`empty-${idx}`} className="rounded-md bg-muted/20" />;
                  const isToday = cell.dateISO === today;
                  const turnoverOverlaps = turnoverDateToOverlapPairs.get(cell.dateISO) ?? 0;
                  const hasTurnoverOverlap = turnoverOverlaps > 0;

                  let cellClassName = "border-border/60 bg-background";
                  if (hasTurnoverOverlap) {
                    cellClassName = "border-amber-300 bg-amber-50";
                  }
                  if (isToday) {
                    cellClassName = hasTurnoverOverlap
                      ? "border-amber-500 bg-amber-100"
                      : "border-primary bg-primary/5";
                  }

                  return (
                    <div
                      key={cell.dateISO}
                      className={`rounded-md border p-1.5 ${cellClassName}`}
                      title={hasTurnoverOverlap ? `${turnoverOverlaps} salida${turnoverOverlaps !== 1 ? "s" : ""} y entrada${turnoverOverlaps !== 1 ? "s" : ""} el mismo día` : undefined}
                    >
                      <div className={`text-xs font-medium mb-1 ${hasTurnoverOverlap ? "text-amber-700" : isToday ? "text-primary" : "text-muted-foreground"}`}>
                        {cell.day}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="absolute inset-0 pointer-events-none">
                {weekSegments.map((seg) => {
                  const completed = seg.reservation.checkOut <= today;
                  const startsThisSegment = seg.startCol > 0;
                  const segWidthCells = seg.endCol - seg.startCol + 1;
                  const leftCellOffset = seg.hasCheckinHalf ? 0.5 : 0;
                  const widthAdjust = (seg.hasCheckinHalf ? 0.5 : 0) + (seg.hasCheckoutHalf ? 0.5 : 0);
                  const leftPct = ((seg.startCol + leftCellOffset) / 7) * 100;
                  const widthPct = (Math.max(0.25, segWidthCells - widthAdjust) / 7) * 100;
                  const top = seg.week * dayCellHeight + barsTopOffset + seg.lane * laneHeight;
                  const showLabel = labelSegmentKeyByReservationId.get(seg.reservation.id) === seg.key;
                  const badgeMeta = reservationBadgeMeta(seg.reservation);
                  const barColorClass = platformBarColorClass(seg.reservation.platform);

                  return (
                    <button
                      key={seg.key}
                      type="button"
                      onClick={() => onEdit(seg.reservation)}
                      className={`absolute h-[27px] sm:h-[25px] text-[10px] text-left px-1 sm:px-1.5 whitespace-nowrap overflow-hidden text-ellipsis pointer-events-auto text-white flex items-center ${barColorClass} ${startsThisSegment ? "rounded-l" : ""} ${seg.hasCheckoutHalf ? "rounded-r" : ""}`}
                      style={{
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                        top: `${top}px`,
                        opacity: completed ? 0.45 : 0.92,
                      }}
                      title={`${reservationBadgeText(seg.reservation)}: ${formatDate(seg.reservation.checkIn)} - ${formatDate(seg.reservation.checkOut)}`}
                    >
                      {showLabel && (
                        <span className="inline-flex min-w-0 items-center gap-1">
                          {badgeMeta.guestsText && <span className="shrink-0">{badgeMeta.guestsText}</span>}
                          {badgeMeta.guestsText && badgeMeta.extras.length > 0 && <span className="shrink-0">·</span>}
                          {badgeMeta.extras.map((extra, idx) => (
                            <span key={`${seg.key}-${extra.key}`} className="inline-flex shrink-0 items-center gap-0.5">
                              {extra.key === "crib" && <CribIcon className="h-3 w-3" aria-label={extra.label} />}
                              {extra.key === "chair" && <HighChairIcon className="h-3 w-3" aria-label={extra.label} />}
                              {extra.key === "bath" && <Bath className="h-3 w-3" aria-label={extra.label} />}
                              {idx < badgeMeta.extras.length - 1 && <span className="shrink-0">+</span>}
                            </span>
                          ))}
                          {(badgeMeta.guestsText || badgeMeta.extras.length > 0) && <span className="shrink-0">·</span>}
                          <span className="truncate">{seg.reservation.guestName}</span>
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              </div>

              {monthReservations.length === 0 && (
                <div className="text-xs text-muted-foreground mt-3">Sin reservas en este mes.</div>
              )}

              {monthReservations.length > 0 && (
                <div className="mt-3 text-[11px] text-muted-foreground">
                  {monthReservations.length} estancia{monthReservations.length !== 1 ? "s" : ""} en {monthName.toLowerCase()}.
                </div>
              )}

              {monthlyTurnoverPairs > 0 && (
                <div className="mt-1 text-[11px] text-amber-700 font-medium">
                  Atencion: {monthlyTurnoverPairs} salida{monthlyTurnoverPairs !== 1 ? "s" : ""} y entrada{monthlyTurnoverPairs !== 1 ? "s" : ""} el mismo dia en este mes.
                </div>
              )}
            </CardContent>
          </Card>
          </div>
        );
      })}
    </div>
  );
}

type ReservationTask = {
  kind: "cleaning" | "handover";
  date: string;
  reservation: Reservation;
};

function ReservationTasks({
  tasks,
}: {
  tasks: ReservationTask[];
}) {
  return (
    <div className="space-y-4">
      {tasks.length === 0 ? (
        <Card className="shadow-sm border-border/60">
          <CardContent className="p-8 text-center text-muted-foreground">
            No hay tareas futuras para el año seleccionado.
          </CardContent>
        </Card>
      ) : (
        <Card className="shadow-sm border-border/60">
          <div className="px-5 py-3 border-b bg-muted/20 flex items-center justify-between">
            <div className="font-semibold">Listado de tareas</div>
            <div className="text-xs text-muted-foreground">{tasks.length} tarea{tasks.length !== 1 ? "s" : ""}</div>
          </div>
          <CardContent className="p-0">
            <div className="divide-y divide-border/60">
              {tasks.map((task, idx) => (
                <div key={`${task.kind}-${task.reservation.id}-${idx}`} className="px-4 py-3 flex items-start justify-between gap-4">
                  <div>
                    {(() => {
                      const babyItems: string[] = [];
                      if (task.reservation.needsCrib) babyItems.push("Cuna");
                      if (task.reservation.needsHighChair) babyItems.push("Trona");
                      if (task.reservation.needsBabyBath) babyItems.push("Bañera bebé");
                      const peopleText = task.reservation.guestsCount > 0 ? ` (${task.reservation.guestsCount})` : "";
                      const babyText = babyItems.length > 0 ? ` + ${babyItems.join(" + ")}` : "";

                      return (
                        <>
                    <div className="flex items-center gap-2 mb-1">
                      <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold uppercase tracking-wide ${task.kind === "cleaning" ? "bg-orange-100 text-orange-700 dark:bg-orange-950/30 dark:text-orange-300" : "bg-blue-100 text-blue-700 dark:bg-blue-950/30 dark:text-blue-300"}`}>
                        {task.kind === "cleaning" ? "Limpieza" : "Entrada llaves"}
                      </span>
                      <span className="text-xs text-muted-foreground">{platformLabel(task.reservation.platform)}</span>
                    </div>
                    <p className="font-medium text-foreground">
                      {task.reservation.guestName}
                      {peopleText}
                      {babyText}
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Check-in: {formatDate(task.reservation.checkIn)} · Check-out: {formatDate(task.reservation.checkOut)} · {task.reservation.nights} noches
                    </p>
                        </>
                      );
                    })()}
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-semibold text-foreground">{formatDate(task.date)}</p>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

const PLATFORM_ORDER: Reservation["platform"][] = ["booking", "airbnb", "vrbo", "private", "own"];

function ReservationListWidgets({
  reservations,
  year,
}: {
  reservations: Reservation[];
  year: number;
}) {
  const byPlatform = PLATFORM_ORDER
    .map((platform) => {
      const rows = reservations.filter((r) => r.status === "active" && r.platform === platform);
      return {
        platform,
        reservations: rows.length,
        nights: rows.reduce((sum, r) => sum + r.nights, 0),
      };
    })
    .filter((row) => row.reservations > 0);

  const activeReservations = reservations.filter((r) => r.status === "active");
  const totalReservations = activeReservations.length;
  const totalNights = activeReservations.reduce((sum, r) => sum + r.nights, 0);
  const cancelledReservations = reservations.filter((r) => r.status === "cancelled").length;

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-border/60 bg-muted/10 px-3 py-2.5">
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <div className="inline-flex items-baseline gap-2">
            <span className="text-sm text-muted-foreground">Reservas</span>
            <span className="text-2xl font-extrabold text-foreground leading-none">{totalReservations}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {cancelledReservations > 0 && (
              <Badge variant="destructive">Canceladas: {cancelledReservations}</Badge>
            )}
            {byPlatform.map((row) => (
              <Badge key={`reservations-tag-${row.platform}`} variant={row.platform as any} className={row.platform === "own" ? "bg-purple-100 text-purple-700 border-purple-200" : ""}>
                {platformLabel(row.platform)}: {row.reservations}
              </Badge>
            ))}
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-border/60 bg-muted/10 px-3 py-2.5">
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <div className="inline-flex items-baseline gap-2">
            <span className="text-sm text-muted-foreground">Noches</span>
            <span className="text-2xl font-extrabold text-foreground leading-none">{totalNights}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {byPlatform.map((row) => (
              <Badge key={`nights-tag-${row.platform}`} variant={row.platform as any} className={row.platform === "own" ? "bg-purple-100 text-purple-700 border-purple-200" : ""}>
                {platformLabel(row.platform)}: {row.nights}
              </Badge>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Reservations() {
  const [year, setYear] = useState(new Date().getFullYear());
  const [viewMode, setViewMode] = useState<"list" | "calendar" | "tasks">("list");
  const [completedCollapsed, setCompletedCollapsed] = useState(true);
  const { data: reservations, isLoading } = useReservations(year);
  const createMut = useCreateAppReservation(year);
  const updateMut = useUpdateAppReservation(year);
  const deleteMut = useDeleteAppReservation(year);
  const queryClient = useQueryClient();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [formPlatform, setFormPlatform] = useState<Reservation["platform"]>("booking");
  const [pricingConfigs, setPricingConfigs] = useState<PricingConfig[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [confirmingImport, setConfirmingImport] = useState(false);
  const [importPreview, setImportPreview] = useState<ImportPreviewResult | null>(null);
  const [importPreviewOpen, setImportPreviewOpen] = useState(false);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [importResultOpen, setImportResultOpen] = useState(false);
  const [importColumnMapping, setImportColumnMapping] = useState<ImportColumnMapping>({});
  const [importPlatformDefault, setImportPlatformDefault] = useState<Reservation["platform"]>("booking");
  const [remappingImport, setRemappingImport] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [currentTaxRate, setCurrentTaxRate] = useState(0.24);
  const [taxConfigs, setTaxConfigs] = useState<ReservationTaxConfig[]>([]);
  const [platformCommissionConfigs, setPlatformCommissionConfigs] = useState(DEFAULT_PLATFORM_COMMISSIONS);

  const { register, handleSubmit, reset, setValue, control, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      platform: "booking",
      status: "active",
      grossAmount: 0,
      platformFee: 0,
      cleaningCost: 0,
      guestsCount: 1,
      childrenCount: 0,
      babiesCount: 0,
      needsCrib: false,
      needsHighChair: false,
      needsBabyBath: false,
    },
  });

  const watchedPlatform = useWatch({ control, name: "platform" });
  const watchedGross = useWatch({ control, name: "grossAmount" });
  const watchedGuestPaid = useWatch({ control, name: "guestPaidAmount" });
  const watchedGuestServiceFee = useWatch({ control, name: "guestServiceFee" });
  const watchedBookingDate = useWatch({ control, name: "bookingDate" });
  const watchedCleaningCost = useWatch({ control, name: "cleaningCost" });
  const watchedCheckIn = useWatch({ control, name: "checkIn" });
  const watchedCheckOut = useWatch({ control, name: "checkOut" });
  const watchedGuestsCount = useWatch({ control, name: "guestsCount" });
  const watchedChildrenCount = useWatch({ control, name: "childrenCount" });
  const watchedBabiesCount = useWatch({ control, name: "babiesCount" });
  const taxDate = watchedCheckIn && watchedCheckOut
    ? getReservationTaxDate(watchedPlatform, watchedCheckIn, watchedCheckOut)
    : watchedCheckIn;

  useEffect(() => {
    let active = true;
    authFetch(`${API_BASE}/api/settings/taxes`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`No se pudieron cargar los impuestos (${res.status})`);
        const taxes: unknown = await res.json();
        if (!Array.isArray(taxes)) throw new Error("La respuesta de impuestos no es válida");
        if (active) setTaxConfigs(taxes as ReservationTaxConfig[]);
      })
      .catch((err) => console.error(err));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    authFetch(`${API_BASE}/api/settings/pricing`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`No se pudo cargar la configuración de limpieza (${res.status})`);
        const configs: unknown = await res.json();
        if (!Array.isArray(configs)) throw new Error("La respuesta de tarifas no es válida");
        if (active) setPricingConfigs(configs as PricingConfig[]);
      })
      .catch((err) => console.error(err));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    authFetch(`${API_BASE}/api/settings/platform-commissions`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`No se pudieron cargar las comisiones (${res.status})`);
        const configs: unknown = await res.json();
        if (!Array.isArray(configs)) throw new Error("La respuesta de comisiones no es válida");
        if (active) {
          setPlatformCommissionConfigs(DEFAULT_PLATFORM_COMMISSIONS.map((defaults) => ({
            ...defaults,
            ...(configs as PlatformCommissionConfig[]).find((config) => config.platform === defaults.platform),
          })));
        }
      })
      .catch((err) => console.error(err));
    return () => { active = false; };
  }, []);

  // Load applicable IRNR based on check-in date.
  useEffect(() => {
    const applicableTax = getApplicableTaxConfig(taxConfigs, "irnr", taxDate);
    setCurrentTaxRate(applicableTax ? applicableTax.percentage / 100 : 0.24);
  }, [taxConfigs, taxDate]);

  const guestPaidAmountProvided = hasGuestPaidAmount(watchedGuestPaid);
  const receivedAmountPreview = guestPaidAmountProvided
    ? calculateReceivedAmount(watchedPlatform, parseLocalizedNumber(watchedGuestPaid) || 0, platformCommissionConfigs, Number(watchedGuestServiceFee) || 0)
    : Number(watchedGross) || 0;

  useEffect(() => {
    if (watchedPlatform === "own") {
      setValue("grossAmount", 0);
    } else if (guestPaidAmountProvided) {
      setValue(
        "grossAmount",
        calculateReceivedAmount(watchedPlatform, parseLocalizedNumber(watchedGuestPaid) || 0, platformCommissionConfigs, Number(watchedGuestServiceFee) || 0),
      );
    }
  }, [watchedPlatform, watchedGuestPaid, watchedGuestServiceFee, guestPaidAmountProvided, platformCommissionConfigs, setValue]);

  useEffect(() => {
    const guestPaid = getGuestPaidTaxBase(watchedGuestPaid, watchedGross);
    if (watchedPlatform === "booking" || watchedPlatform === "airbnb" || watchedPlatform === "vrbo") {
      setValue("platformFee", parseFloat((guestPaid * currentTaxRate).toFixed(2)));
    } else {
      setValue("platformFee", 0);
    }
  }, [watchedGross, watchedGuestPaid, watchedPlatform, currentTaxRate, setValue]);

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
        const defaultCost = getConfiguredCleaningCost(nights, watchedCheckOut, pricingConfigs);
        // Only update if it's a new reservation or the cost looks like a default value
        if (!editingId) {
          setValue("cleaningCost", defaultCost);
        }
      }
    }
  }, [watchedCheckIn, watchedCheckOut, editingId, pricingConfigs, setValue]);

  useEffect(() => {
    if (watchedPlatform === "own") {
      setValue("grossAmount", 0);
      setValue("platformFee", 0);
    }
  }, [watchedPlatform, setValue]);

  const openCreate = () => {
    setEditingId(null);
    setFormPlatform("booking");
    setSaveError(null);
    reset({
      platform: "booking",
      status: "active",
      grossAmount: 0,
      platformFee: 0,
      cleaningCost: 0,
      guestsCount: 1,
      childrenCount: 0,
      babiesCount: 0,
      guestPaidAmount: undefined,
      guestServiceFee: undefined,
      needsCrib: false,
      needsHighChair: false,
      needsBabyBath: false,
      notes: "",
      guestName: "",
      bookingDate: new Date().toISOString().slice(0, 10),
      checkIn: "",
      checkOut: "",
    });
    setDialogOpen(true);
  };

  const openEdit = (res: Reservation) => {
    setEditingId(res.id);
    setFormPlatform(res.platform);
    setSaveError(null);
    reset({
      platform: res.platform,
      status: res.status ?? "active",
      guestName: res.guestName,
      bookingDate: res.bookingDate,
      checkIn: res.checkIn,
      checkOut: res.checkOut,
      grossAmount: res.grossAmount,
      bookingGrossAmount: res.bookingGrossAmount,
      guestPaidAmount: res.guestPaidAmount,
      guestServiceFee: res.guestServiceFee,
      platformFee: res.platformFee,
      cleaningCost: res.cleaningCost,
      guestsCount: res.guestsCount,
      childrenCount: res.childrenCount,
      babiesCount: res.babiesCount,
      needsCrib: res.needsCrib,
      needsHighChair: res.needsHighChair,
      needsBabyBath: res.needsBabyBath,
      notes: res.notes || "",
    });
    setDialogOpen(true);
  };

  useEffect(() => {
    const requestedId = new URLSearchParams(window.location.search).get("reservationId");
    if (!requestedId || !reservations) return;
    const target = reservations.find((item) => item.id === Number(requestedId));
    if (target) {
      openEdit(target);
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, [reservations]);

  const onSubmit = (data: FormData) => {
    setSaveError(null);
    if (!editingId && data.platform !== "own" && data.guestPaidAmount === undefined) {
      setSaveError("Indica el total pagado por el huésped para calcular el bruto recibido.");
      return;
    }
    const reservationData = {
      ...data,
      guestServiceFee: data.platform === "vrbo" ? data.guestServiceFee : undefined,
      grossAmount: data.status === "cancelled" ? 0 : data.guestPaidAmount !== undefined
        ? calculateReceivedAmount(data.platform, data.guestPaidAmount, platformCommissionConfigs, Number(data.guestServiceFee) || 0)
        : data.grossAmount,
    };
    const callbacks = {
      onSuccess: (savedReservation: Reservation) => {
        queryClient.setQueryData<Reservation[]>(getListReservationsQueryKey({ year }), (current) => {
          if (!current) return [savedReservation];
          const idx = current.findIndex((reservation) => reservation.id === savedReservation.id);
          if (idx === -1) {
            return [...current, savedReservation].sort((a, b) => a.checkIn.localeCompare(b.checkIn) || a.id - b.id);
          }
          const next = [...current];
          next[idx] = savedReservation;
          return next.sort((a, b) => a.checkIn.localeCompare(b.checkIn) || a.id - b.id);
        });
        setDialogOpen(false);
        queryClient.invalidateQueries({ queryKey: ["reservations"] });
        queryClient.invalidateQueries({ queryKey: getGetYearSummaryQueryKey(year ?? new Date().getFullYear()) });
      },
      onError: () => setSaveError("Error al guardar. Comprueba los datos e inténtalo de nuevo."),
    };
    if (editingId) {
      updateMut.mutate({ id: editingId, ...reservationData }, callbacks);
    } else {
      createMut.mutate(reservationData, callbacks);
    }
  };

  const handleCancel = (reservation: Reservation) => {
    if (!window.confirm(`¿Cancelar la reserva de ${reservation.guestName}? Se pondrán sus importes a cero y dejará de contar en los totales.`)) return;

    updateMut.mutate({
      id: reservation.id,
      platform: reservation.platform,
      status: "cancelled",
      guestName: reservation.guestName,
      bookingDate: reservation.bookingDate,
      checkIn: reservation.checkIn,
      checkOut: reservation.checkOut,
      grossAmount: 0,
      bookingGrossAmount: 0,
      guestPaidAmount: 0,
      platformFee: 0,
      cleaningCost: 0,
      guestsCount: reservation.guestsCount,
      childrenCount: reservation.childrenCount,
      babiesCount: reservation.babiesCount,
      needsCrib: reservation.needsCrib,
      needsHighChair: reservation.needsHighChair,
      needsBabyBath: reservation.needsBabyBath,
      notes: reservation.notes ?? undefined,
    }, {
      onSuccess: (savedReservation) => {
        queryClient.setQueryData<Reservation[]>(getListReservationsQueryKey({ year }), (current) =>
          current?.map((row) => row.id === savedReservation.id ? savedReservation : row) ?? current
        );
        queryClient.invalidateQueries({ queryKey: ["reservations"] });
        queryClient.invalidateQueries({ queryKey: getGetYearSummaryQueryKey(year) });
      },
      onError: () => window.alert("No se pudo cancelar la reserva. Inténtalo de nuevo."),
    });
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
      const previewRes = await authFetch(`${API_BASE}/api/import/preview`, { method: "POST", body: formData });
      const previewParsed = await parseApiResponse(previewRes);

      if (previewParsed.ok) {
        const preview = previewParsed.data as ImportPreviewResult;
        setImportPreview(preview);
        setImportColumnMapping(preview.mapping ?? {});
        setImportPlatformDefault((preview.platformDefault as Reservation["platform"]) ?? "booking");
        setImportPreviewOpen(true);
        return;
      }

      if (previewParsed.status === 404) {
        throw new Error("El servidor no soporta previsualización de importación. Actualiza la API para poder confirmar reservas antes de importar.");
      }

      throw new Error(previewParsed.error || "No se pudo previsualizar la importación");
    } catch (err) {
      setImportResult({ message: "Error al importar el archivo.", reservationsImported: 0, reservationsSkipped: 0, withdrawalsImported: 0, withdrawalsSkipped: 0, errors: [String(err)] });
      setImportResultOpen(true);
    } finally {
      setImporting(false);
    }
  };

  const handleApplyImportMapping = async () => {
    if (!importPreview) return;
    setRemappingImport(true);
    try {
      const res = await authFetch(`${API_BASE}/api/import/preview/remap`, {
        method: "POST",
        body: JSON.stringify({
          token: importPreview.token,
          mapping: importColumnMapping,
          platformDefault: importPlatformDefault,
        }),
      });
      const parsed = await parseApiResponse(res);
      if (!parsed.ok) throw new Error(parsed.error || "No se pudo recalcular la previsualización");
      const preview = parsed.data as ImportPreviewResult;
      setImportPreview(preview);
      setImportColumnMapping(preview.mapping ?? {});
      setImportPlatformDefault((preview.platformDefault as Reservation["platform"]) ?? importPlatformDefault);
    } catch (err) {
      setImportResult({
        message: "Error al aplicar el mapeo de columnas.",
        reservationsImported: 0,
        reservationsSkipped: 0,
        withdrawalsImported: 0,
        withdrawalsSkipped: 0,
        errors: [String(err)],
      });
      setImportResultOpen(true);
    } finally {
      setRemappingImport(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!importPreview) return;
    const shouldRefreshCurrentYear = importPreview.reservations.some((reservation) => reservation.year === year);
    setConfirmingImport(true);
    try {
      const res = await authFetch(`${API_BASE}/api/import/confirm`, {
        method: "POST",
        body: JSON.stringify({ token: importPreview.token }),
      });
      const parsed = await parseApiResponse(res);
      if (!parsed.ok) throw new Error(parsed.error || "No se pudo confirmar la importación");

      setImportPreviewOpen(false);
      setImportPreview(null);
      setImportResult(parsed.data as ImportResult);
      setImportResultOpen(true);
      if ((parsed.data as ImportResult).reservationsImported > 0 && shouldRefreshCurrentYear) {
        queryClient.invalidateQueries({ queryKey: getListReservationsQueryKey({ year }) });
        queryClient.refetchQueries({ queryKey: getListReservationsQueryKey({ year }), type: "active" });
        queryClient.invalidateQueries({ queryKey: getGetYearSummaryQueryKey(year) });
      }
    } catch (err) {
      setImportResult({ message: "Error al confirmar la importación.", reservationsImported: 0, reservationsSkipped: 0, withdrawalsImported: 0, withdrawalsSkipped: 0, errors: [String(err)] });
      setImportResultOpen(true);
    } finally {
      setConfirmingImport(false);
    }
  };

  const today = new Date().toISOString().split("T")[0];
  const pastRes = (reservations ?? []).filter(r => r.checkOut <= today);
  const futureRes = (reservations ?? []).filter(r => r.checkOut > today);

  const futureReservations = (reservations ?? []).filter(
    (r) => r.status === "active" && (r.checkOut >= today || r.checkIn >= today)
  );

  const tasksList: ReservationTask[] = [];
  for (const reservation of futureReservations) {
    if (reservation.checkOut >= today) {
      tasksList.push({ kind: "cleaning", date: reservation.checkOut, reservation });
    }
    if (reservation.checkIn >= today) {
      tasksList.push({ kind: "handover", date: reservation.checkIn, reservation });
    }
  }

  tasksList.sort((a, b) => {
    const dateCmp = a.date.localeCompare(b.date);
    if (dateCmp !== 0) return dateCmp;
    if (a.kind !== b.kind) return a.kind === "cleaning" ? -1 : 1;
    return a.reservation.id - b.reservation.id;
  });

  function sectionTotals(rows: typeof pastRes) {
    const activeRows = rows.filter(r => r.status === "active");
    const financial = activeRows.filter(r => r.platform !== "own");
    const totalCleaning = activeRows.reduce((s, r) => s + r.cleaningCost, 0);
    const totalNet = financial.reduce((s, r) => s + r.netAmount, 0);
    return {
      gross: financial.reduce((s, r) => s + displayedGrossAmount(r), 0),
      irnr: financial.reduce((s, r) => s + (r.irnrAmount ?? r.platformFee), 0),
      taxes: financial.reduce((s, r) => s + (r.taxesAmount ?? 0), 0),
      net: totalNet,
      cleaning: totalCleaning,
      profit: totalNet - totalCleaning,
    };
  }

  const pastTotals = sectionTotals(pastRes);
  const futureTotals = sectionTotals(futureRes);
  const taxablePlatform = watchedPlatform === "booking" || watchedPlatform === "airbnb" || watchedPlatform === "vrbo";
  const guestPaidTaxBase = getGuestPaidTaxBase(watchedGuestPaid, watchedGross);
  const applicableIrnr = getApplicableTaxConfig(taxConfigs, "irnr", taxDate);
  const applicableOutputVat = getApplicableTaxConfig(taxConfigs, "output_vat", taxDate);
  const watchedStayNights = watchedCheckIn && watchedCheckOut
    ? Math.max(1, Math.round(
        (new Date(`${watchedCheckOut}T00:00:00Z`).getTime() - new Date(`${watchedCheckIn}T00:00:00Z`).getTime())
        / (1000 * 60 * 60 * 24),
      ))
    : null;
  const outputVatApplies = Boolean(
    watchedBookingDate >= OUTPUT_VAT_BOOKING_DATE &&
    watchedStayNights !== null &&
    watchedStayNights <= 30,
  );
  const estimatedTaxes = taxablePlatform
    ? [
        {
          key: `irnr-${applicableIrnr?.effectiveFrom ?? "default"}`,
          concept: applicableIrnr?.concept ?? "IRNR",
          percentage: applicableIrnr?.percentage ?? currentTaxRate * 100,
          amount: Math.round(guestPaidTaxBase * (applicableIrnr?.percentage ?? currentTaxRate * 100) / 100 * 100) / 100,
        },
        ...(applicableOutputVat && outputVatApplies ? [{
          key: `output-vat-${applicableOutputVat.effectiveFrom}`,
          concept: applicableOutputVat.concept,
          percentage: applicableOutputVat.percentage,
          amount: Math.round((guestPaidTaxBase * applicableOutputVat.percentage / (100 + applicableOutputVat.percentage)) * 100) / 100,
        }] : []),
      ]
    : [];
  const totalEstimatedTaxes = estimatedTaxes.reduce((total, tax) => total + tax.amount, 0);
  const commissionCalculationBase = Math.max(
    0,
    getGuestPaidTaxBase(watchedGuestPaid, watchedGross) -
      (watchedPlatform === "vrbo" ? Number(watchedGuestServiceFee) || 0 : 0),
  );
  const estimatedCommissions = calculatePlatformCommissionBreakdown(
    watchedPlatform,
    commissionCalculationBase,
    platformCommissionConfigs,
  );
  const totalEstimatedCommissions = estimatedCommissions.reduce((total, commission) => total + commission.amount, 0);
  const estimatedNet = Math.round((
    guestPaidTaxBase -
    (watchedPlatform === "vrbo" ? Number(watchedGuestServiceFee) || 0 : 0) -
    totalEstimatedCommissions -
    totalEstimatedTaxes
  ) * 100) / 100;
  const estimatedBenefit = Math.round((estimatedNet - (Number(watchedCleaningCost) || 0)) * 100) / 100;

  return (
    <Layout>
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-4">
        <div>
          <h1 className="text-3xl font-display font-extrabold text-foreground">Reservas</h1>
          <p className="text-muted-foreground mt-1">Gestiona los ingresos y estancias</p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <div className="inline-flex rounded-lg border bg-muted p-1">
            <button
              type="button"
              onClick={() => setViewMode("list")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition ${viewMode === "list" ? "bg-background text-foreground shadow" : "text-muted-foreground"}`}
            >
              <List size={15} /> Lista
            </button>
            <button
              type="button"
              onClick={() => setViewMode("calendar")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition ${viewMode === "calendar" ? "bg-background text-foreground shadow" : "text-muted-foreground"}`}
            >
              <CalendarDays size={15} /> Calendario
            </button>
            <button
              type="button"
              onClick={() => setViewMode("tasks")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition ${viewMode === "tasks" ? "bg-background text-foreground shadow" : "text-muted-foreground"}`}
            >
              <CalendarClock size={15} /> Tareas
            </button>
          </div>
          <Select value={year.toString()} onChange={(e) => setYear(parseInt(e.target.value))} className="w-32 font-bold">
            {[2023, 2024, 2025, 2026, 2027].map(y => <option key={y} value={y}>{y}</option>)}
          </Select>
          <input ref={fileInputRef} type="file" accept=".xlsx,.xls,.csv,text/csv" className="hidden" onChange={handleFileChange} />
          <Button variant="outline" onClick={handleImportClick} disabled={importing} className="gap-2">
            <FileUp size={18} />{importing ? "Importando..." : "Importar archivo"}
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
              <FileUp size={18} /> Importar archivo
            </Button>
          </CardContent>
        </Card>
      ) : (
        viewMode === "list" ? (
        <div className="space-y-6">
          <ReservationListWidgets reservations={reservations ?? []} year={year} />

          {/* Past reservations */}
          {pastRes.length > 0 && (
            <Card className="shadow-sm border-border/60">
              <div className="flex items-center gap-2 px-5 py-3 border-b bg-muted/20">
                <History size={16} className="text-muted-foreground" />
                <span className="font-semibold text-sm text-muted-foreground uppercase tracking-wide">Estancias completadas</span>
                <span className="ml-auto text-xs text-muted-foreground">{pastRes.length} reserva{pastRes.length !== 1 ? "s" : ""}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2"
                  onClick={() => setCompletedCollapsed((prev) => !prev)}
                >
                  {completedCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                </Button>
              </div>
              {!completedCollapsed && (
                <CardContent className="p-0">
                  <ReservationsTable rows={pastRes} onEdit={openEdit} onDelete={handleDelete} onCancel={handleCancel} totals={pastTotals} />
                </CardContent>
              )}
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
                <ReservationsTable rows={futureRes} onEdit={openEdit} onDelete={handleDelete} onCancel={handleCancel} totals={futureTotals} future />
              </CardContent>
            </Card>
          )}

        </div>
        ) : viewMode === "calendar" ? (
          <ReservationCalendar year={year} reservations={reservations ?? []} onEdit={openEdit} />
        ) : (
          <ReservationTasks tasks={tasksList} />
        )
      )}

      {/* New/Edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen} title={editingId ? "Editar Reserva" : "Nueva Reserva"}>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2 col-span-2 sm:col-span-1">
              <Label>Plataforma</Label>
              <Select
                {...register("platform", {
                  onChange: (event) => setFormPlatform(event.target.value as Reservation["platform"]),
                })}
              >
                <option value="booking">Booking</option>
                <option value="airbnb">Airbnb</option>
                <option value="vrbo">Vrbo</option>
                <option value="private">Privado</option>
                <option value="own">Visita Propia</option>
              </Select>
            </div>
            {editingId && (
              <div className="space-y-2 col-span-2 sm:col-span-1">
                <Label>Estado</Label>
                <Select {...register("status")}>
                  <option value="active">Activa</option>
                  <option value="cancelled">Cancelada</option>
                </Select>
              </div>
            )}
            <div className="space-y-2 col-span-2 sm:col-span-1">
              <Label>{watchedPlatform === "own" ? "Descripción / referencia" : "Nombre del Huésped"}</Label>
              <Input {...register("guestName")} placeholder={watchedPlatform === "own" ? "Ej. Vacaciones agosto" : "Ej. John Doe"} />
              {errors.guestName && <span className="text-xs text-destructive">{errors.guestName.message}</span>}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2 col-span-2 sm:col-span-1">
              <Label>Fecha de reserva</Label>
              <Input type="date" {...register("bookingDate")} />
              {errors.bookingDate && <span className="text-xs text-destructive">{errors.bookingDate.message}</span>}
            </div>
            <div className="space-y-2">
              <Label>Check-In</Label>
              <Input type="date" {...register("checkIn")} />
            </div>
            <div className="space-y-2">
              <Label>Check-Out</Label>
              <Input type="date" {...register("checkOut")} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-2">
              <Label>Adultos</Label>
              <Input type="text" inputMode="numeric" value={Math.max(1, Number(watchedGuestsCount ?? 1) - Number(watchedChildrenCount ?? 0) - Number(watchedBabiesCount ?? 0))} onChange={(e) => {
                const adults = Math.max(1, parseLocalizedNumber(e.target.value) || 1);
                setValue("guestsCount", adults + Number(watchedChildrenCount ?? 0) + Number(watchedBabiesCount ?? 0), { shouldDirty: true, shouldValidate: true });
              }} />
              {errors.guestsCount && <span className="text-xs text-destructive">{errors.guestsCount.message}</span>}
            </div>
            <div className="space-y-2">
              <Label>Niños</Label>
              <Input type="text" inputMode="numeric" value={Number(watchedChildrenCount ?? 0)} onChange={(e) => {
                const children = Math.max(0, parseLocalizedNumber(e.target.value) || 0);
                const adults = Math.max(1, Number(watchedGuestsCount ?? 1) - Number(watchedChildrenCount ?? 0) - Number(watchedBabiesCount ?? 0));
                setValue("childrenCount", children, { shouldDirty: true, shouldValidate: true });
                setValue("guestsCount", adults + children + Number(watchedBabiesCount ?? 0), { shouldDirty: true, shouldValidate: true });
              }} />
              {errors.childrenCount && <span className="text-xs text-destructive">{errors.childrenCount.message}</span>}
            </div>
            <div className="space-y-2">
              <Label>Bebés</Label>
              <Input type="text" inputMode="numeric" value={Number(watchedBabiesCount ?? 0)} onChange={(e) => {
                const babies = Math.max(0, parseLocalizedNumber(e.target.value) || 0);
                const adults = Math.max(1, Number(watchedGuestsCount ?? 1) - Number(watchedChildrenCount ?? 0) - Number(watchedBabiesCount ?? 0));
                setValue("babiesCount", babies, { shouldDirty: true, shouldValidate: true });
                setValue("guestsCount", adults + Number(watchedChildrenCount ?? 0) + babies, { shouldDirty: true, shouldValidate: true });
              }} />
              {errors.babiesCount && <span className="text-xs text-destructive">{errors.babiesCount.message}</span>}
            </div>
            <div className="space-y-2 sm:col-span-3">
              <Label>Equipamiento bebé</Label>
              <div className="flex flex-nowrap items-center gap-x-4 text-sm rounded-lg border border-border/60 p-2.5 bg-background">
                <label className="inline-flex items-center gap-2"><input type="checkbox" {...register("needsCrib")} /> Cuna</label>
                <label className="inline-flex items-center gap-2"><input type="checkbox" {...register("needsHighChair")} /> Trona</label>
                <label className="inline-flex items-center gap-2"><input type="checkbox" {...register("needsBabyBath")} /> Bañera de bebé</label>
              </div>
            </div>
          </div>

          <div className="space-y-3 p-4 bg-muted/30 rounded-xl border border-border/50">
            {watchedPlatform === "own" ? (
              <p className="text-sm text-purple-700 bg-purple-50 rounded-lg px-3 py-2 border border-purple-200">
                Visita propia — sin ingresos de alquiler. Solo se registra el coste de limpieza.
              </p>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Total pagado por huésped (€)</Label>
                  <Input type="text" inputMode="decimal" {...register("guestPaidAmount", { setValueAs: (value) => value === "" ? undefined : parseLocalizedNumber(value) })} />
                  <p className="text-xs text-muted-foreground">
                    Se usa para calcular automáticamente el bruto recibido y los impuestos.
                  </p>
                </div>
                <div className="flex items-center justify-between rounded-md border bg-background px-3 py-2">
                  <span className="text-sm text-muted-foreground">Bruto recibido estimado</span>
                  <span className="font-semibold">{formatCurrency(receivedAmountPreview)}</span>
                </div>
              </div>
            )}
            {formPlatform === "vrbo" && (
              <div className="space-y-2 border-t border-border/40 pt-3">
                <Label>Guest service fee (€)</Label>
                <Input type="text" inputMode="decimal" {...register("guestServiceFee", { setValueAs: (value) => value === "" ? undefined : parseLocalizedNumber(value) })} placeholder="Importe indicado por Vrbo" />
                <p className="text-xs text-muted-foreground">Introduce el importe exacto que muestra Vrbo. No se calcula a partir de otros importes.</p>
              </div>
            )}
            {watchedPlatform !== "own" && (
              <div className="space-y-1 border-t border-border/40 pt-2 text-xs text-muted-foreground">
                <p className="font-medium text-foreground">Comisiones estimadas</p>
                {estimatedCommissions.length > 0 ? (
                  <>
                    {estimatedCommissions.map((commission) => (
                      <div key={commission.key} className="flex justify-between gap-4">
                        <span>{commission.concept} ({commission.percentage.toLocaleString("es-ES", { maximumFractionDigits: 2 })} %)</span>
                        <span>-{formatCurrency(commission.amount)}</span>
                      </div>
                    ))}
                    <div className="flex justify-between gap-4 border-t border-border/40 pt-1 font-semibold text-foreground">
                      <span>Total comisiones</span>
                      <span>-{formatCurrency(totalEstimatedCommissions)}</span>
                    </div>
                  </>
                ) : (
                  <p>No hay comisiones de plataforma aplicables.</p>
                )}
              </div>
            )}
            {watchedPlatform !== "own" && (
              <div className="space-y-1 border-t border-border/40 pt-2 text-xs text-muted-foreground">
                <p className="font-medium text-foreground">Impuestos estimados</p>
                {estimatedTaxes.length > 0 ? (
                  <>
                    {estimatedTaxes.map((tax) => (
                      <div key={tax.key} className="flex justify-between gap-4">
                        <span>{tax.concept} ({tax.percentage.toLocaleString("es-ES", { maximumFractionDigits: 2 })} %)</span>
                        <span>-{formatCurrency(tax.amount)}</span>
                      </div>
                    ))}
                    <div className="flex justify-between gap-4 border-t border-border/40 pt-1 font-semibold text-foreground">
                      <span>Total impuestos</span>
                      <span>-{formatCurrency(totalEstimatedTaxes)}</span>
                    </div>
                  </>
                ) : (
                  <p>No hay impuestos aplicables para esta plataforma.</p>
                )}
              </div>
            )}
            <div className="space-y-2">
              <Label>Coste Limpieza (€)</Label>
              <Input type="text" inputMode="decimal" {...register("cleaningCost", { setValueAs: parseLocalizedNumber })} />
            </div>
            {watchedPlatform !== "own" && (
              <div className="space-y-1 border-t border-border/40 pt-2 text-xs text-muted-foreground">
                <div className="flex justify-between gap-4">
                  <span>Total pagado por huésped</span>
                  <span>{formatCurrency(guestPaidTaxBase)}</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span>− Comisiones</span>
                  <span>−{formatCurrency(totalEstimatedCommissions)}</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span>− Impuestos</span>
                  <span>−{formatCurrency(totalEstimatedTaxes)}</span>
                </div>
                <div className="flex justify-between gap-4 border-t border-border/40 pt-1 font-semibold text-foreground">
                  <span>= Neto estimado</span>
                  <span>{formatCurrency(estimatedNet)}</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span>− Limpieza</span>
                  <span>−{formatCurrency(Number(watchedCleaningCost) || 0)}</span>
                </div>
                <div className="flex justify-between gap-4 border-t border-border/40 pt-1 font-bold text-foreground">
                  <span>= Beneficio estimado</span>
                  <span>{formatCurrency(estimatedBenefit)}</span>
                </div>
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

      {/* Import preview dialog */}
      <Dialog
        open={importPreviewOpen}
        onOpenChange={setImportPreviewOpen}
        title="Revisar importación de reservas"
        contentClassName="max-w-[96vw] lg:max-w-6xl"
      >
        {importPreview && (
          <div className="space-y-4">
            <div className="flex items-start gap-3 p-4 rounded-xl bg-muted/40">
              <AlertCircle className="text-muted-foreground shrink-0 mt-0.5" size={20} />
              <div className="space-y-1">
                <p className="text-sm font-medium">{importPreview.message}</p>
                <p className="text-xs text-muted-foreground">La tabla inferior muestra exactamente las reservas que se van a importar.</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-lg bg-green-50 dark:bg-green-950/20 text-center">
                <div className="text-2xl font-bold text-green-600">{importPreview.reservationsToImport}</div>
                <div className="text-xs text-muted-foreground mt-1">Reservas listas para importar</div>
              </div>
              <div className="p-3 rounded-lg bg-muted/40 text-center">
                <div className="text-2xl font-bold text-muted-foreground">{importPreview.reservationsSkipped}</div>
                <div className="text-xs text-muted-foreground mt-1">Reservas omitidas al procesar</div>
              </div>
            </div>

            <div className="space-y-3 rounded-lg border border-border/60 p-3">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-semibold">Mapeo de columnas del archivo</p>
                <Button type="button" variant="outline" onClick={handleApplyImportMapping} disabled={remappingImport || confirmingImport}>
                  {remappingImport ? "Aplicando..." : "Aplicar mapeo"}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">Puedes cambiar cómo se mapea cada columna del archivo a los campos de la reserva antes de confirmar.</p>
              <p className="text-xs text-muted-foreground">Si el archivo no incluye la fecha de reserva, se usará la fecha de importación.</p>
              <div className="grid grid-cols-[170px_1fr] items-center gap-2">
                <span className="text-xs text-muted-foreground">Plataforma</span>
                <Select
                  value={importPlatformDefault}
                  onChange={(e) => setImportPlatformDefault(e.target.value as Reservation["platform"])}
                  className="h-8 text-xs"
                >
                  <option value="booking">Booking</option>
                  <option value="airbnb">Airbnb</option>
                  <option value="vrbo">Vrbo</option>
                  <option value="private">Privado</option>
                </Select>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {IMPORT_MAPPING_FIELDS.map((field) => (
                  <div key={field.key} className="grid grid-cols-[170px_1fr] items-center gap-2">
                    <span className="text-xs text-muted-foreground">{field.label}</span>
                    <Select
                      value={importColumnMapping[field.key] ?? ""}
                      onChange={(e) => {
                        const value = e.target.value;
                        setImportColumnMapping((prev) => ({
                          ...prev,
                          [field.key]: value || undefined,
                        }));
                      }}
                      className="h-8 text-xs"
                    >
                      <option value="">(sin asignar)</option>
                      {importPreview.columns.map((column) => (
                        <option key={`${field.key}-${column.key}`} value={column.key}>{column.label}</option>
                      ))}
                    </Select>
                  </div>
                ))}
              </div>
            </div>

            <div className="max-h-80 overflow-auto rounded-lg border border-border/60">
              <Table>
                <TableHeader className="bg-muted/30 sticky top-0 z-10">
                  <TableRow>
                    <TableHead>Plataforma</TableHead>
                    <TableHead>Huésped</TableHead>
                    <TableHead className="text-right">A/N/B</TableHead>
                    <TableHead>Entrada</TableHead>
                    <TableHead>Salida</TableHead>
                    <TableHead className="text-right">Noches</TableHead>
                    <TableHead className="text-right">Bruto</TableHead>
                    <TableHead className="text-right">IRNR</TableHead>
                    <TableHead className="text-right">Neto</TableHead>
                    <TableHead className="text-right">Limpieza</TableHead>
                    <TableHead className="text-right">Año</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {importPreview.reservations.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={11} className="text-center text-sm text-muted-foreground py-6">
                        No hay reservas válidas para importar.
                      </TableCell>
                    </TableRow>
                  ) : (
                    importPreview.reservations.map((reservation, index) => (
                      <TableRow key={`${reservation.source}-${index}`}>
                        <TableCell>
                          <Badge variant={reservation.platform as any} className={reservation.platform === "own" ? "bg-purple-100 text-purple-700 border-purple-200" : ""}>
                            {platformLabel(reservation.platform)}
                          </Badge>
                        </TableCell>
                        <TableCell className="font-medium">{reservation.guestName}</TableCell>
                        <TableCell className="text-right">{`${Math.max(0, (reservation.guestsCount ?? 1) - (reservation.childrenCount ?? 0) - (reservation.babiesCount ?? 0))}/${reservation.childrenCount ?? 0}/${reservation.babiesCount ?? 0}`}</TableCell>
                        <TableCell>{formatDate(reservation.checkIn)}</TableCell>
                        <TableCell>{formatDate(reservation.checkOut)}</TableCell>
                        <TableCell className="text-right">{reservation.nights}</TableCell>
                        <TableCell className="text-right">{formatCurrency(reservation.grossAmount)}</TableCell>
                        <TableCell className="text-right text-destructive">-{formatCurrency(reservation.platformFee)}</TableCell>
                        <TableCell className="text-right">{formatCurrency(reservation.netAmount)}</TableCell>
                        <TableCell className="text-right text-orange-600">-{formatCurrency(reservation.cleaningCost)}</TableCell>
                        <TableCell className="text-right">{reservation.year}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>

            {importPreview.errors.length > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-semibold text-destructive">Incidencias detectadas ({importPreview.errors.length}):</p>
                <div className="max-h-24 overflow-y-auto space-y-1">
                  {importPreview.errors.map((err, i) => (
                    <p key={i} className="text-xs text-destructive bg-destructive/5 px-3 py-1.5 rounded">{err}</p>
                  ))}
                </div>
              </div>
            )}

            <div className="pt-2 flex justify-end gap-3">
              <Button type="button" variant="outline" onClick={() => setImportPreviewOpen(false)}>Cancelar</Button>
              <Button type="button" onClick={handleConfirmImport} disabled={confirmingImport || importPreview.reservationsToImport === 0}>
                {confirmingImport ? "Importando..." : "Confirmar importación"}
              </Button>
            </div>
          </div>
        )}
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
