import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import {
  reservationsTable,
  insertReservationSchema,
  cleaningsTable,
  withdrawalsTable,
  pricingConfigTable,
  expensesConfigTable,
  expensesTable,
  taxConfigTable,
  platformCommissionConfigTable,
  recurringExpensesTable,
  recurringExpenseAmountsTable,
  and,
  desc,
  eq,
  gte,
  lte,
  or,
  sql,
} from "@workspace/db";
import { z } from "zod";
import { getCleaningCostFromDB } from "../lib/pricing";
import { enqueueReservationNotification } from "../lib/reservation-notifications";

const router: IRouter = Router();
const DEFAULT_CLEANER_NAME = "Nevi";
const OUTPUT_VAT_BOOKING_DATE = "2026-12-01";

function mapReservation(
  r: typeof reservationsTable.$inferSelect,
  taxConfigs: (typeof taxConfigTable.$inferSelect)[] = [],
) {
  return {
    id: r.id,
    platform: r.platform,
    status: r.status,
    guestName: r.guestName,
    bookingDate: r.bookingDate,
    checkIn: r.checkIn,
    checkOut: r.checkOut,
    nights: r.nights,
    grossAmount: parseFloat(r.grossAmount),
    bookingGrossAmount: r.bookingGrossAmount !== null && r.bookingGrossAmount !== undefined ? parseFloat(r.bookingGrossAmount) : undefined,
    guestPaidAmount: r.guestPaidAmount !== null && r.guestPaidAmount !== undefined ? parseFloat(r.guestPaidAmount) : undefined,
    guestServiceFee: r.guestServiceFee !== null && r.guestServiceFee !== undefined ? parseFloat(r.guestServiceFee) : undefined,
    taxesAmount: getReservationTaxesAmount(r, taxConfigs),
    irnrAmount: getReservationTaxesBreakdown(r, taxConfigs).find((tax) => tax.taxType === "irnr")?.amount ?? 0,
    platformFee: parseFloat(r.platformFee),
    netAmount: parseFloat(r.netAmount),
    cleaningCost: parseFloat(r.cleaningCost),
    guestsCount: r.guestsCount,
    childrenCount: r.childrenCount,
    babiesCount: r.babiesCount,
    needsCrib: r.needsCrib,
    needsHighChair: r.needsHighChair,
    needsBabyBath: r.needsBabyBath,
    year: r.year,
    month: r.month,
    notes: r.notes,
    createdAt: r.createdAt,
  };
}

function calcNights(checkIn: string, checkOut: string): number {
  const inDate = new Date(`${checkIn}T00:00:00Z`);
  const outDate = new Date(`${checkOut}T00:00:00Z`);
  const nights = Math.round((outDate.getTime() - inDate.getTime()) / (1000 * 60 * 60 * 24));
  return Math.max(1, nights);
}

function isBusinessDay(date: Date) {
  const day = date.getUTCDay();
  return day !== 0 && day !== 6;
}

function nextBusinessDay(date: Date) {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + 1);
  while (!isBusinessDay(d)) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

function addBusinessDays(date: Date, days: number) {
  const d = new Date(date);
  let remaining = days;
  while (remaining > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (isBusinessDay(d)) remaining--;
  }
  return d;
}

export function accountingDateForReservation(platform: string, checkIn: string, checkOut: string) {
  const inDate = new Date(`${checkIn}T00:00:00Z`);
  const outDate = new Date(`${checkOut}T00:00:00Z`);
  if (platform === "booking") return nextBusinessDay(addBusinessDays(outDate, 2));
  return nextBusinessDay(inDate);
}

function getApplicableTax(
  taxConfigs: (typeof taxConfigTable.$inferSelect)[],
  taxType: "irnr" | "output_vat",
  date: string,
) {
  return taxConfigs
    .filter((config) =>
      config.taxType === taxType &&
      config.effectiveFrom <= date &&
      (!config.effectiveTo || config.effectiveTo >= date),
    )
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
}

function getReservationTaxesAmount(
  reservation: typeof reservationsTable.$inferSelect,
  taxConfigs: (typeof taxConfigTable.$inferSelect)[],
) {
  return getReservationTaxesBreakdown(reservation, taxConfigs)
    .reduce((total, tax) => total + tax.amount, 0);
}

function calculateReservationTaxes(
  platform: string,
  bookingDate: string,
  checkIn: string,
  checkOut: string,
  nights: number,
  guestPaidAmount: number | null | undefined,
  grossAmount: number,
  taxConfigs: (typeof taxConfigTable.$inferSelect)[],
) {
  if (!["booking", "airbnb", "vrbo"].includes(platform)) return [];

  const date = accountingDateForReservation(platform, checkIn, checkOut)
    .toISOString()
    .slice(0, 10);
  const base = Number(guestPaidAmount ?? grossAmount);
  const irnr = getApplicableTax(taxConfigs, "irnr", date);
  const outputVat = bookingDate >= OUTPUT_VAT_BOOKING_DATE && nights <= 30
    ? getApplicableTax(taxConfigs, "output_vat", date)
    : undefined;
  const irnrRate = irnr ? Number(irnr.percentage) / 100 : 0.24;
  const outputVatRate = outputVat ? Number(outputVat.percentage) : 0;
  const irnrAmount = Math.round(base * irnrRate * 100) / 100;
  const outputVatAmount = outputVatRate > 0
    ? Math.round((base * outputVatRate / (100 + outputVatRate)) * 100) / 100
    : 0;

  return [
    { id: irnr?.id ?? null, taxType: "irnr" as const, concept: irnr?.concept ?? "IRNR", amount: irnrAmount },
    ...(outputVat && outputVatAmount > 0
      ? [{ id: outputVat.id, taxType: "output_vat" as const, concept: outputVat.concept, amount: outputVatAmount }]
      : []),
  ];
}

function getReservationTaxesBreakdown(
  reservation: typeof reservationsTable.$inferSelect,
  taxConfigs: (typeof taxConfigTable.$inferSelect)[],
) {
  return calculateReservationTaxes(
    reservation.platform,
    reservation.bookingDate,
    reservation.checkIn,
    reservation.checkOut,
    reservation.nights,
    reservation.guestPaidAmount,
    Number(reservation.grossAmount),
    taxConfigs,
  );
}

export async function calculateReservationAmounts(
  platform: string,
  bookingDate: string,
  checkIn: string,
  checkOut: string,
  nights: number,
  guestPaidAmount: number | null | undefined,
  grossAmount: number,
) {
  const taxConfigs = await db.select().from(taxConfigTable);
  const taxes = calculateReservationTaxes(platform, bookingDate, checkIn, checkOut, nights, guestPaidAmount, grossAmount, taxConfigs);
  return {
    platformFee: taxes.find((tax) => tax.taxType === "irnr")?.amount ?? 0,
    netAmount: calculateNetAmount(grossAmount, taxes),
  };
}
function calculateNetAmount(grossAmount: number, taxes: { amount: number }[]) {
  const totalTaxes = taxes.reduce((total, tax) => total + tax.amount, 0);
  return Math.round((grossAmount - totalTaxes) * 100) / 100;
}

const defaultPlatformCommissions = {
  booking: { commissionPercentage: 15, paymentFeePercentage: 1.3, commissionVatPercentage: 21 },
  airbnb: { commissionPercentage: 15.5, paymentFeePercentage: 0, commissionVatPercentage: 0 },
  vrbo: { commissionPercentage: 12, paymentFeePercentage: 0, commissionVatPercentage: 0 },
};

export async function calculateReceivedAmount(platform: string, guestPaidAmount: number) {
  if (platform === "own") return 0;
  if (platform === "private") return guestPaidAmount;
  if (!(platform in defaultPlatformCommissions)) return guestPaidAmount;

  const [config] = await db.select()
    .from(platformCommissionConfigTable)
    .where(eq(platformCommissionConfigTable.platform, platform));
  const defaults = defaultPlatformCommissions[platform as keyof typeof defaultPlatformCommissions];
  const commissionPercentage = Number(config?.commissionPercentage ?? defaults.commissionPercentage);
  const paymentFeePercentage = Number(config?.paymentFeePercentage ?? defaults.paymentFeePercentage);
  const commissionVatPercentage = Number(config?.commissionVatPercentage ?? defaults.commissionVatPercentage);
  const commission = guestPaidAmount * commissionPercentage / 100;
  const paymentFee = guestPaidAmount * paymentFeePercentage / 100;
  const commissionVat = (commission + paymentFee) * commissionVatPercentage / 100;
  const totalDeductions = Math.round(commission * 100) / 100
    + Math.round(paymentFee * 100) / 100
    + Math.round(commissionVat * 100) / 100;
  return Math.round((guestPaidAmount - totalDeductions) * 100) / 100;
}

export async function autoCreateCleaning(reservationId: number, checkOut: string, nights: number) {
  const today = new Date().toISOString().split("T")[0];
  const [existing] = await db.select().from(cleaningsTable)
    .where(eq(cleaningsTable.reservationId, reservationId));
  const dateObj = new Date(`${checkOut}T00:00:00Z`);
  const year = dateObj.getUTCFullYear();
  const month = dateObj.getUTCMonth() + 1;
  const cost = await getCleaningCostFromDB(nights, checkOut);

  if (existing) {
    // Keep manually overridden prices and payment history, but keep the linked
    // cleaning aligned with a reservation whose checkout date has changed.
    await db.update(cleaningsTable).set({
      date: checkOut,
      year,
      month,
      ...(existing.isCustomPrice ? {} : { cost: cost.toString() }),
    }).where(eq(cleaningsTable.id, existing.id));
    return;
  }
  if (checkOut > today) return;

  await db.insert(cleaningsTable).values({
    date: checkOut,
    cost: cost.toString(),
    cleanerName: DEFAULT_CLEANER_NAME,
    reservationId,
    year,
    month,
    paid: false,
  });
}

router.get("/reservations", async (req, res) => {
  const year = req.query.year ? parseInt(req.query.year as string) : undefined;
  const platform = req.query.platform as string | undefined;

  let conditions = [];
  if (year) {
    conditions.push(
      or(
        eq(reservationsTable.year, year),
        sql`EXTRACT(year FROM ${reservationsTable.checkOut}::date) = ${year}`
      )
    );
  }
  if (platform) conditions.push(eq(reservationsTable.platform, platform));

  const rows = await db.select().from(reservationsTable)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(reservationsTable.checkIn);
  const taxConfigs = await db.select().from(taxConfigTable);

  res.json(rows.map((row) => mapReservation(row, taxConfigs)));
});

router.post("/reservations", async (req, res) => {
  const parsed = insertReservationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid data", details: parsed.error.issues });
    return;
  }

  const data = parsed.data;
  const nights = calcNights(data.checkIn, data.checkOut);
  const grossAmount = data.guestPaidAmount !== undefined
    ? await calculateReceivedAmount(data.platform, data.guestPaidAmount)
    : data.grossAmount;
  const bookingDate = data.bookingDate ?? new Date().toISOString().slice(0, 10);
  const taxConfigs = await db.select().from(taxConfigTable);
  const reservationTaxes = calculateReservationTaxes(
    data.platform, bookingDate, data.checkIn, data.checkOut, nights,
    data.guestPaidAmount, grossAmount, taxConfigs,
  );
  const platformFee = reservationTaxes.find((tax) => tax.taxType === "irnr")?.amount ?? 0;
  const netAmount = calculateNetAmount(grossAmount, reservationTaxes);
  const guestsCount = data.guestsCount ?? 1;
  const childrenCount = data.childrenCount ?? 0;
  const babiesCount = data.babiesCount ?? 0;
  const needsCrib = data.needsCrib ?? false;
  const needsHighChair = data.needsHighChair ?? false;
  const needsBabyBath = data.needsBabyBath ?? false;
  const accountingDate = accountingDateForReservation(data.platform, data.checkIn, data.checkOut);
  const year = accountingDate.getUTCFullYear();
  const month = accountingDate.getUTCMonth() + 1;

  const [row] = await db.insert(reservationsTable).values({
    platform: data.platform,
    status: "active",
    guestName: data.guestName,
    bookingDate,
    checkIn: data.checkIn,
    checkOut: data.checkOut,
    nights,
    netAmount: netAmount.toString(),
    grossAmount: grossAmount.toString(),
    bookingGrossAmount: data.bookingGrossAmount !== undefined ? data.bookingGrossAmount.toString() : null,
    guestPaidAmount: data.guestPaidAmount !== undefined ? data.guestPaidAmount.toString() : null,
    guestServiceFee: data.platform === "vrbo" && data.guestServiceFee !== undefined ? data.guestServiceFee.toString() : null,
    platformFee: platformFee.toString(),
    cleaningCost: data.cleaningCost.toString(),
    guestsCount,
    childrenCount,
    babiesCount,
    needsCrib,
    needsHighChair,
    needsBabyBath,
    notes: data.notes,
    year,
    month,
    lastSyncedAt: new Date(),
  }).returning();

  await autoCreateCleaning(row.id, row.checkOut, row.nights);
  await enqueueReservationNotification(row.id, "new");

  res.status(201).json(mapReservation(row, taxConfigs));
});

router.put("/reservations/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  const [existing] = await db.select().from(reservationsTable).where(eq(reservationsTable.id, id));
  if (!existing) {
    res.status(404).json({ error: "Reservation not found" });
    return;
  }

  const parsed = insertReservationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid data", details: parsed.error.issues });
    return;
  }

  const data = parsed.data;
  const status = data.status ?? existing.status;
  const nights = calcNights(data.checkIn, data.checkOut);
  const cancelled = status === "cancelled";
  const grossAmount = cancelled ? 0 : data.guestPaidAmount !== undefined
    ? await calculateReceivedAmount(data.platform, data.guestPaidAmount)
    : data.grossAmount;
  const bookingDate = data.bookingDate ?? existing.bookingDate;
  const taxConfigs = await db.select().from(taxConfigTable);
  const reservationTaxes = cancelled ? [] : calculateReservationTaxes(
    data.platform, bookingDate, data.checkIn, data.checkOut, nights,
    data.guestPaidAmount, grossAmount, taxConfigs,
  );
  const platformFee = reservationTaxes.find((tax) => tax.taxType === "irnr")?.amount ?? 0;
  const netAmount = calculateNetAmount(grossAmount, reservationTaxes);
  const guestsCount = data.guestsCount ?? existing.guestsCount ?? 1;
  const childrenCount = data.childrenCount ?? existing.childrenCount ?? 0;
  const babiesCount = data.babiesCount ?? existing.babiesCount ?? 0;
  const needsCrib = data.needsCrib ?? existing.needsCrib ?? false;
  const needsHighChair = data.needsHighChair ?? existing.needsHighChair ?? false;
  const needsBabyBath = data.needsBabyBath ?? existing.needsBabyBath ?? false;
  const accountingDate = accountingDateForReservation(data.platform, data.checkIn, data.checkOut);
  const year = accountingDate.getUTCFullYear();
  const month = accountingDate.getUTCMonth() + 1;

  const [row] = await db.update(reservationsTable).set({
    platform: data.platform,
    status,
    guestName: data.guestName,
    bookingDate,
    checkIn: data.checkIn,
    checkOut: data.checkOut,
    nights,
    netAmount: netAmount.toString(),
    grossAmount: grossAmount.toString(),
    bookingGrossAmount: cancelled ? "0" : data.bookingGrossAmount !== undefined ? data.bookingGrossAmount.toString() : null,
    guestPaidAmount: cancelled ? "0" : data.guestPaidAmount !== undefined ? data.guestPaidAmount.toString() : null,
    guestServiceFee: !cancelled && data.platform === "vrbo" && data.guestServiceFee !== undefined ? data.guestServiceFee.toString() : null,
    platformFee: platformFee.toString(),
    cleaningCost: cancelled ? "0" : data.cleaningCost.toString(),
    guestsCount,
    childrenCount,
    babiesCount,
    needsCrib,
    needsHighChair,
    needsBabyBath,
    notes: data.notes,
    year,
    month,
    lastSyncedAt: new Date(),
  }).where(eq(reservationsTable.id, id)).returning();

  if (!row) {
    res.status(404).json({ error: "Reservation not found" });
    return;
  }

  if (row.status === "active") await autoCreateCleaning(row.id, row.checkOut, row.nights);
  await enqueueReservationNotification(row.id, row.status === "cancelled" ? "cancelled" : "modified");

  res.json(mapReservation(row, taxConfigs));
});

router.delete("/reservations/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  await db.delete(reservationsTable).where(eq(reservationsTable.id, id));
  res.status(204).send();
});

router.get("/summary/:year", async (req, res) => {
  const year = parseInt(req.params.year);
  const ytd = req.query.ytd === "true";
  const today = new Date().toISOString().split("T")[0];

  let rows = await db.select().from(reservationsTable).where(eq(reservationsTable.year, year));
  if (ytd) {
    rows = rows.filter(r => r.checkOut <= today);
  }

  rows = rows.filter(r => {
    const accountingDate = accountingDateForReservation(r.platform, r.checkIn, r.checkOut);
    const accountingYear = accountingDate.getUTCFullYear();
    return accountingYear === year && (!ytd || accountingDate.toISOString().slice(0, 10) <= today);
  });

  const cancelledReservationCount = rows.filter(r => r.status === "cancelled").length;
  const financialRows = rows.filter(r => r.status === "active" && r.platform !== "own");
  const taxConfigs = await db.select().from(taxConfigTable);
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  const taxBreakdown = new Map<string, {
    id: number | null;
    taxType: "irnr" | "output_vat";
    concept: string;
    amount: number;
  }>();
  for (const config of taxConfigs) {
    if (config.effectiveFrom <= yearEnd && (!config.effectiveTo || config.effectiveTo >= yearStart)) {
      taxBreakdown.set(String(config.id), {
        id: config.id,
        taxType: config.taxType,
        concept: config.concept,
        amount: 0,
      });
    }
  }

  const byPlatform: Record<string, { gross: number; fees: number; net: number; count: number }> = {};
  const byMonthMap: Record<number, { month: number; gross: number; fees: number; net: number; cleaningCosts: number; reservationCount: number; byPlatform: Record<string, number> }> = {};

  let totalGross = 0, totalFees = 0, totalNet = 0, totalOutputVat = 0, totalIrnr = 0, totalTaxes = 0;

  for (const r of financialRows) {
    const gross = parseFloat(r.grossAmount);
    const fees = parseFloat(r.platformFee);
    const net = parseFloat(r.netAmount);
    for (const tax of getReservationTaxesBreakdown(r, taxConfigs)) {
      const key = tax.id === null ? `fallback-${tax.taxType}` : String(tax.id);
      const accumulatedTax = taxBreakdown.get(key) ?? { ...tax, amount: 0 };
      accumulatedTax.amount += tax.amount;
      taxBreakdown.set(key, accumulatedTax);
      totalTaxes += tax.amount;
      if (tax.taxType === "irnr") totalIrnr += tax.amount;
      if (tax.taxType === "output_vat") totalOutputVat += tax.amount;
    }

    totalGross += gross;
    totalFees += fees;
    totalNet += net;

    if (!byPlatform[r.platform]) byPlatform[r.platform] = { gross: 0, fees: 0, net: 0, count: 0 };
    byPlatform[r.platform].gross += gross;
    byPlatform[r.platform].fees += fees;
    byPlatform[r.platform].net += net;
    byPlatform[r.platform].count += 1;

    if (!byMonthMap[r.month]) byMonthMap[r.month] = { month: r.month, gross: 0, fees: 0, net: 0, cleaningCosts: 0, reservationCount: 0, byPlatform: {} };
    byMonthMap[r.month].gross += gross;
    byMonthMap[r.month].fees += fees;
    byMonthMap[r.month].net += net;
    byMonthMap[r.month].reservationCount += 1;
    byMonthMap[r.month].byPlatform[r.platform] = (byMonthMap[r.month].byPlatform[r.platform] || 0) + net;
  }

  // Limpiezas pasadas desde tabla cleanings
  let cleaningRows = await db.select().from(cleaningsTable).where(eq(cleaningsTable.year, year));
  if (ytd) cleaningRows = cleaningRows.filter(c => c.date <= today);
  const cancelledReservationIds = new Set(
    (await db.select({ id: reservationsTable.id })
      .from(reservationsTable)
      .where(eq(reservationsTable.status, "cancelled")))
      .map(r => r.id),
  );
  cleaningRows = cleaningRows.filter(c => c.reservationId == null || !cancelledReservationIds.has(c.reservationId));
  let totalCleaningCosts = cleaningRows.reduce((s, c) => s + parseFloat(c.cost), 0);

  for (const c of cleaningRows) {
    if (!byMonthMap[c.month]) byMonthMap[c.month] = { month: c.month, gross: 0, fees: 0, net: 0, cleaningCosts: 0, reservationCount: 0, byPlatform: {} };
    byMonthMap[c.month].cleaningCosts += parseFloat(c.cost);
  }

  // Limpiezas futuras desde reservas (no creadas en tabla cleanings)
  const reservationIdsInCleanings = new Set(cleaningRows.map(c => c.reservationId));
  for (const r of rows.filter(reservation => reservation.status === "active")) {
    const checkOut = r.checkOut;
    // Solo incluir si es futuro Y no está en tabla cleanings
    if (checkOut > today && !reservationIdsInCleanings.has(r.id)) {
      const cleaningCost = parseFloat(r.cleaningCost);
      totalCleaningCosts += cleaningCost;
      if (!byMonthMap[r.month]) byMonthMap[r.month] = { month: r.month, gross: 0, fees: 0, net: 0, cleaningCosts: 0, reservationCount: 0, byPlatform: {} };
      byMonthMap[r.month].cleaningCosts += cleaningCost;
    }
  }

  let withdrawalRows = await db.select().from(withdrawalsTable).where(eq(withdrawalsTable.year, year));
  if (ytd) withdrawalRows = withdrawalRows.filter(w => w.date <= today);
  const totalWithdrawn = withdrawalRows.reduce((s, w) => s + parseFloat(w.amount), 0);
  const totalCleaningPending = Math.max(0, totalCleaningCosts - totalWithdrawn);
  const totalCleaningPaid = Math.min(totalWithdrawn, totalCleaningCosts);

  res.json({
    year,
    totalGross,
    totalPlatformFees: totalFees,
    totalIrnr: Math.round(totalIrnr * 100) / 100,
    totalOutputVat: Math.round(totalOutputVat * 100) / 100,
    totalTaxes: Math.round(totalTaxes * 100) / 100,
    taxBreakdown: [...taxBreakdown.values()].map((tax) => ({
      ...tax,
      amount: Math.round(tax.amount * 100) / 100,
    })),
    totalNet,
    totalCleaningCosts,
    totalCleaningPaid,
    totalCleaningPending,
    reservationCount: financialRows.length,
    cancelledReservationCount,
    byPlatform,
    byMonth: Object.values(byMonthMap).sort((a, b) => a.month - b.month),
  });
});

const balanceForecastSchema = z.object({
  currentBankBalance: z.coerce.number(),
  year: z.coerce.number(),
  month: z.coerce.number(),
});

router.post("/balance-forecast", async (req, res) => {
  const parsed = balanceForecastSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Invalid data" }); return; }

  const { currentBankBalance, year, month } = parsed.data;
  const expensesForMonth = await getExpensesForMonth(year, month);

  const today = new Date().toISOString().split("T")[0];

  const reservationRows = await db.select().from(reservationsTable)
    .where(and(eq(reservationsTable.year, year), eq(reservationsTable.month, month)));

  const futureReservations = reservationRows.filter(r => r.status === "active" && r.checkOut > today);
  const netIncomeThisMonth = futureReservations.reduce((s, r) => s + parseFloat(r.netAmount), 0);

  const yearCleanings = await db.select().from(cleaningsTable)
    .where(eq(cleaningsTable.year, year));
  const cancelledIds = new Set(
    (await db.select({ id: reservationsTable.id })
      .from(reservationsTable)
      .where(eq(reservationsTable.status, "cancelled")))
      .map(r => r.id),
  );
  const activeYearCleanings = yearCleanings.filter(c => c.reservationId == null || !cancelledIds.has(c.reservationId));
  const yearWithdrawals = await db.select().from(withdrawalsTable)
    .where(eq(withdrawalsTable.year, year));

  const totalCleaningPot = activeYearCleanings.reduce((s, c) => s + parseFloat(c.cost), 0);
  const totalWithdrawn = yearWithdrawals.reduce((s, w) => s + parseFloat(w.amount), 0);
  const pendingCleaningCosts = Math.max(0, totalCleaningPot - totalWithdrawn);

  const projectedBalance = currentBankBalance + netIncomeThisMonth - pendingCleaningCosts - expensesForMonth.total;
  const hasSufficientFunds = projectedBalance >= 0;
  const shortfall = hasSufficientFunds ? 0 : Math.abs(projectedBalance);

  res.json({
    currentBankBalance,
    pendingCleaningCosts,
    monthlyExpenses: expensesForMonth.total,
    netIncomeThisMonth,
    projectedBalance,
    hasSufficientFunds,
    shortfall,
    details: `Saldo actual: ${currentBankBalance.toFixed(2)}€ + Ingresos netos pendientes: ${netIncomeThisMonth.toFixed(2)}€ - Bote limpieza pendiente: ${pendingCleaningCosts.toFixed(2)}€ - Gastos previstos: ${expensesForMonth.total.toFixed(2)}€ = ${projectedBalance.toFixed(2)}€`,
  });
});

const runwayForecastSchema = z.object({
  currentBankBalance: z.coerce.number(),
});

const expenseForecastQuerySchema = z.object({
  year: z.coerce.number().int().min(2000).max(2200),
  month: z.coerce.number().int().min(1).max(12),
});

function getExpenseForecastCutoff(configs: { effectiveFrom: string; monthlyAmount: string }[]) {
  const sorted = [...configs].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  let hasLegacyForecast = false;
  for (const config of sorted) {
    if (Number(config.monthlyAmount) > 0) hasLegacyForecast = true;
    if (hasLegacyForecast && Number(config.monthlyAmount) === 0) return config.effectiveFrom;
  }
  return null;
}

function getScheduledDate(year: number, month: number, day: number) {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1, Math.min(day, lastDay))).toISOString().slice(0, 10);
}

async function getExpensesForMonth(year: number, month: number) {
  const [configs, recurring, amounts, expenses] = await Promise.all([
    db.select().from(expensesConfigTable),
    db.select().from(recurringExpensesTable),
    db.select().from(recurringExpenseAmountsTable),
    db.select().from(expensesTable).where(and(
      eq(expensesTable.year, year),
      eq(expensesTable.month, month),
    )),
  ]);
  return calculateExpensesForMonth(configs, recurring, amounts, expenses, year, month);
}

function calculateExpensesForMonth(
  configs: { effectiveFrom: string; monthlyAmount: string }[],
  recurring: (typeof recurringExpensesTable.$inferSelect)[],
  amounts: (typeof recurringExpenseAmountsTable.$inferSelect)[],
  expenses: (typeof expensesTable.$inferSelect)[],
  year: number,
  month: number,
) {
  const monthStart = `${year}-${String(month).padStart(2, "0")}-01`;
  const cutoff = getExpenseForecastCutoff(configs);
  const legacyModeActive = cutoff == null && configs.some((config) => Number(config.monthlyAmount) > 0);
  const useLegacyForecast = !cutoff || monthStart < cutoff;
  const applicableConfig = [...configs]
    .filter((config) => config.effectiveFrom <= monthStart)
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  const legacyForecast = useLegacyForecast && applicableConfig
    ? Number(applicableConfig.monthlyAmount)
    : 0;

  const inCutoverPeriod = (expense: typeof expenses[number]) =>
    expense.isLegacyOneOff ||
    expense.recurrenceId == null ||
    (!legacyModeActive && (!cutoff || expense.date >= cutoff));
  const monthlyExpenses = expenses.filter(inCutoverPeriod);
  let registeredExpenses = 0;
  let recurringExpenses = 0;
  for (const expense of monthlyExpenses) {
    if (expense.recurrenceId != null) {
      if (expense.status === "confirmed" || expense.status === "pending") {
        recurringExpenses += Number(expense.amount);
      }
    } else if (expense.status === "confirmed") {
      registeredExpenses += Number(expense.amount);
    }
  }

  for (const recurrence of recurring) {
    if (
      legacyModeActive ||
      !recurrence.active ||
      (recurrence.frequency === "annual" && recurrence.monthOfYear !== month) ||
      (recurrence.frequency === "quarterly" &&
        (recurrence.monthOfYear == null || (month - recurrence.monthOfYear + 12) % 3 !== 0))
    ) continue;
    const scheduledFor = getScheduledDate(year, month, recurrence.dayOfMonth);
    if (
      scheduledFor < recurrence.startDate ||
      (recurrence.endDate && scheduledFor > recurrence.endDate) ||
      (cutoff && scheduledFor < cutoff)
    ) continue;
    const existingExpense = expenses.find((expense) =>
      expense.recurrenceId === recurrence.id && expense.scheduledFor === scheduledFor,
    );
    if (existingExpense) continue;

    const amount = amounts
      .filter((item) => item.recurrenceId === recurrence.id && item.effectiveFrom <= scheduledFor)
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
    if (amount) recurringExpenses += Number(amount.amount);
  }

  return {
    legacyForecast,
    recurringExpenses,
    registeredExpenses,
    total: legacyForecast + recurringExpenses + registeredExpenses,
    cutoff,
    legacyModeActive,
  };
}

router.get("/expense-forecast", async (req, res) => {
  const parsed = expenseForecastQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const { year, month } = parsed.data;
  res.json({ year, month, ...(await getExpensesForMonth(year, month)) });
});

router.post("/runway-forecast", async (req, res) => {
  const parsed = runwayForecastSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Invalid data" }); return; }

  const { currentBankBalance } = parsed.data;
  const today = new Date().toISOString().split("T")[0];
  const currentYear = new Date().getFullYear();

  const yearCleaningsForRunway = await db.select().from(cleaningsTable)
    .where(eq(cleaningsTable.year, currentYear));
  const cancelledIdsForRunway = new Set(
    (await db.select({ id: reservationsTable.id })
      .from(reservationsTable)
      .where(eq(reservationsTable.status, "cancelled")))
      .map(r => r.id),
  );
  const activeYearCleaningsForRunway = yearCleaningsForRunway
    .filter(c => c.reservationId == null || !cancelledIdsForRunway.has(c.reservationId));
  const yearWithdrawalsForRunway = await db.select().from(withdrawalsTable)
    .where(eq(withdrawalsTable.year, currentYear));
  const currentPot = activeYearCleaningsForRunway.reduce((s, c) => s + parseFloat(c.cost), 0);
  const totalWithdrawn = yearWithdrawalsForRunway.reduce((s, w) => s + parseFloat(w.amount), 0);
  const pendingBote = Math.max(0, currentPot - totalWithdrawn);

  const futureRows = await db.select().from(reservationsTable)
    .where(and(
      sql`${reservationsTable.checkOut} > ${today}`,
      eq(reservationsTable.status, "active"),
    ));

  const pricingConfigs = await db
    .select()
    .from(pricingConfigTable)
    .orderBy(desc(pricingConfigTable.effectiveFrom));

  const [expensesConfigs, recurringExpenses, recurringAmounts, expenseRows] = await Promise.all([
    db.select().from(expensesConfigTable),
    db.select().from(recurringExpensesTable),
    db.select().from(recurringExpenseAmountsTable),
    db.select().from(expensesTable)
      .where(and(gte(expensesTable.year, currentYear), lte(expensesTable.year, currentYear + 10))),
  ]);

  function getCleaningCostSync(nights: number, checkoutDate: string): number {
    const config = pricingConfigs.find(c => c.effectiveFrom <= checkoutDate);
    if (!config) return nights < 15 ? 55 : 75;
    return nights < 15 ? parseFloat(config.shortStayCost) : parseFloat(config.longStayCost);
  }

  const futureByMonth = futureRows.reduce<Record<string, { income: number; cleaningCosts: number; reservationCount: number }>>((acc, r) => {
    const key = `${r.year}-${r.month}`;
    if (!acc[key]) acc[key] = { income: 0, cleaningCosts: 0, reservationCount: 0 };
    acc[key].income += parseFloat(r.netAmount);
    acc[key].cleaningCosts += getCleaningCostSync(r.nights, r.checkOut);
    acc[key].reservationCount += 1;
    return acc;
  }, {});

  const currentMonth = new Date().getMonth() + 1;
  let year = currentYear;
  let month = currentMonth;
  let balance = currentBankBalance - pendingBote;
  const enrichedMonths = [];
  const maxMonths = 120; // Límite de seguridad: 10 años
  const currentMonthExpense = calculateExpensesForMonth(
    expensesConfigs,
    recurringExpenses,
    recurringAmounts,
    expenseRows.filter((expense) => expense.year === currentYear && expense.month === currentMonth),
    currentYear,
    currentMonth,
  ).total;

  while (balance >= 0 && enrichedMonths.length < maxMonths) {
    const key = `${year}-${month}`;
    const data = futureByMonth[key] ?? { income: 0, cleaningCosts: 0, reservationCount: 0 };
    const label = new Date(year, month - 1, 1).toLocaleDateString("es-ES", { month: "short", year: "numeric" });
    const periodExpense = calculateExpensesForMonth(
      expensesConfigs,
      recurringExpenses,
      recurringAmounts,
      expenseRows.filter((expense) => expense.year === year && expense.month === month),
      year,
      month,
    ).total;
    const netChange = data.income - data.cleaningCosts - periodExpense;
    
    balance += netChange;
    
    enrichedMonths.push({
      year,
      month,
      label,
      income: data.income,
      cleaningCosts: data.cleaningCosts,
      expenses: periodExpense,
      netChange,
      runningBalance: balance,
      hasFunds: balance >= 0,
      reservationCount: data.reservationCount,
    });

    month++;
    if (month > 12) {
      month = 1;
      year++;
    }
  }

  res.json({
    currentBankBalance,
    pendingBote,
    balanceAfterBote: currentBankBalance - pendingBote,
    monthlyExpenses: currentMonthExpense,
    months: enrichedMonths,
    sustainableMonths: enrichedMonths.filter(m => m.hasFunds).length,
    runsOutAt: enrichedMonths.find(m => !m.hasFunds) ?? null,
  });
});

export default router;
