import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { reservationsTable, insertReservationSchema, cleaningsTable, withdrawalsTable, pricingConfigTable, expensesConfigTable } from "@workspace/db";
import { and, desc, eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getCleaningCostFromDB } from "../lib/pricing";

const router: IRouter = Router();
const DEFAULT_CLEANER_NAME = "Nevi";

function mapReservation(r: typeof reservationsTable.$inferSelect) {
  return {
    id: r.id,
    platform: r.platform,
    guestName: r.guestName,
    checkIn: r.checkIn,
    checkOut: r.checkOut,
    nights: r.nights,
    grossAmount: parseFloat(r.grossAmount),
    bookingGrossAmount: r.bookingGrossAmount !== null && r.bookingGrossAmount !== undefined ? parseFloat(r.bookingGrossAmount) : undefined,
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

function accountingDateForReservation(platform: string, checkIn: string, checkOut: string) {
  const inDate = new Date(`${checkIn}T00:00:00Z`);
  const outDate = new Date(`${checkOut}T00:00:00Z`);
  if (platform === "booking") return nextBusinessDay(addBusinessDays(outDate, 2));
  return nextBusinessDay(inDate);
}

async function autoCreateCleaning(reservationId: number, checkOut: string, nights: number) {
  const today = new Date().toISOString().split("T")[0];
  if (checkOut > today) return;

  const existing = await db.select({ id: cleaningsTable.id })
    .from(cleaningsTable)
    .where(eq(cleaningsTable.reservationId, reservationId));
  if (existing.length > 0) return;

  const dateObj = new Date(checkOut);
  const year = dateObj.getFullYear();
  const month = dateObj.getMonth() + 1;
  const cost = await getCleaningCostFromDB(nights, checkOut);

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

  res.json(rows.map(mapReservation));
});

router.post("/reservations", async (req, res) => {
  const parsed = insertReservationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid data", details: parsed.error.issues });
    return;
  }

  const data = parsed.data;
  const nights = calcNights(data.checkIn, data.checkOut);
  const platformFee = (data.platform === "private" || data.platform === "own") ? 0 : data.platformFee;
  const netAmount = data.grossAmount - platformFee;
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
    guestName: data.guestName,
    checkIn: data.checkIn,
    checkOut: data.checkOut,
    nights,
    netAmount: netAmount.toString(),
    grossAmount: data.grossAmount.toString(),
    bookingGrossAmount: data.bookingGrossAmount !== undefined ? data.bookingGrossAmount.toString() : null,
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
  }).returning();

  await autoCreateCleaning(row.id, row.checkOut, row.nights);

  res.status(201).json(mapReservation(row));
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
  const nights = calcNights(data.checkIn, data.checkOut);
  const platformFee = (data.platform === "private" || data.platform === "own") ? 0 : data.platformFee;
  const netAmount = data.grossAmount - platformFee;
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
    guestName: data.guestName,
    checkIn: data.checkIn,
    checkOut: data.checkOut,
    nights,
    netAmount: netAmount.toString(),
    grossAmount: data.grossAmount.toString(),
    bookingGrossAmount: data.bookingGrossAmount !== undefined ? data.bookingGrossAmount.toString() : null,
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
  }).where(eq(reservationsTable.id, id)).returning();

  if (!row) {
    res.status(404).json({ error: "Reservation not found" });
    return;
  }

  await autoCreateCleaning(row.id, row.checkOut, row.nights);

  res.json(mapReservation(row));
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

  const financialRows = rows.filter(r => r.platform !== "own");

  const byPlatform: Record<string, { gross: number; fees: number; net: number; count: number }> = {};
  const byMonthMap: Record<number, { month: number; gross: number; fees: number; net: number; cleaningCosts: number; reservationCount: number; byPlatform: Record<string, number> }> = {};

  let totalGross = 0, totalFees = 0, totalNet = 0;

  for (const r of financialRows) {
    const gross = parseFloat(r.grossAmount);
    const fees = parseFloat(r.platformFee);
    const net = parseFloat(r.netAmount);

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
  let totalCleaningCosts = cleaningRows.reduce((s, c) => s + parseFloat(c.cost), 0);

  for (const c of cleaningRows) {
    if (!byMonthMap[c.month]) byMonthMap[c.month] = { month: c.month, gross: 0, fees: 0, net: 0, cleaningCosts: 0, reservationCount: 0, byPlatform: {} };
    byMonthMap[c.month].cleaningCosts += parseFloat(c.cost);
  }

  // Limpiezas futuras desde reservas (no creadas en tabla cleanings)
  const reservationIdsInCleanings = new Set(cleaningRows.map(c => c.reservationId));
  for (const r of rows) {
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
    totalNet,
    totalCleaningCosts,
    totalCleaningPaid,
    totalCleaningPending,
    reservationCount: financialRows.length,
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

  const today = new Date().toISOString().split("T")[0];

  const reservationRows = await db.select().from(reservationsTable)
    .where(and(eq(reservationsTable.year, year), eq(reservationsTable.month, month)));

  const futureReservations = reservationRows.filter(r => r.checkOut > today);
  const netIncomeThisMonth = futureReservations.reduce((s, r) => s + parseFloat(r.netAmount), 0);

  const yearCleanings = await db.select().from(cleaningsTable)
    .where(eq(cleaningsTable.year, year));
  const yearWithdrawals = await db.select().from(withdrawalsTable)
    .where(eq(withdrawalsTable.year, year));

  const totalCleaningPot = yearCleanings.reduce((s, c) => s + parseFloat(c.cost), 0);
  const totalWithdrawn = yearWithdrawals.reduce((s, w) => s + parseFloat(w.amount), 0);
  const pendingCleaningCosts = Math.max(0, totalCleaningPot - totalWithdrawn);

  const projectedBalance = currentBankBalance + netIncomeThisMonth - pendingCleaningCosts;
  const hasSufficientFunds = projectedBalance >= 0;
  const shortfall = hasSufficientFunds ? 0 : Math.abs(projectedBalance);

  res.json({
    currentBankBalance,
    pendingCleaningCosts,
    netIncomeThisMonth,
    projectedBalance,
    hasSufficientFunds,
    shortfall,
    details: `Saldo actual: ${currentBankBalance.toFixed(2)}€ + Ingresos netos pendientes: ${netIncomeThisMonth.toFixed(2)}€ - Bote limpieza pendiente: ${pendingCleaningCosts.toFixed(2)}€ = ${projectedBalance.toFixed(2)}€`,
  });
});

const runwayForecastSchema = z.object({
  currentBankBalance: z.coerce.number(),
  monthlyExpenses: z.coerce.number().min(0),
});

function getExpenseForMonth(configs: { effectiveFrom: string; monthlyAmount: string }[], year: number, month: number): number {
  if (!configs.length) return 0;
  
  const targetDate = new Date(year, month - 1, 1).toISOString().split("T")[0];
  const sorted = [...configs].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  
  for (let i = sorted.length - 1; i >= 0; i--) {
    const config = sorted[i];
    if (config.effectiveFrom <= targetDate) {
      return parseFloat(config.monthlyAmount);
    }
  }
  
  return 0;
}

router.post("/runway-forecast", async (req, res) => {
  const parsed = runwayForecastSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Invalid data" }); return; }

  const { currentBankBalance, monthlyExpenses } = parsed.data;
  const today = new Date().toISOString().split("T")[0];
  const currentYear = new Date().getFullYear();

  const yearCleaningsForRunway = await db.select().from(cleaningsTable)
    .where(eq(cleaningsTable.year, currentYear));
  const yearWithdrawalsForRunway = await db.select().from(withdrawalsTable)
    .where(eq(withdrawalsTable.year, currentYear));
  const currentPot = yearCleaningsForRunway.reduce((s, c) => s + parseFloat(c.cost), 0);
  const totalWithdrawn = yearWithdrawalsForRunway.reduce((s, w) => s + parseFloat(w.amount), 0);
  const pendingBote = Math.max(0, currentPot - totalWithdrawn);

  const futureRows = await db.select().from(reservationsTable)
    .where(sql`${reservationsTable.checkOut} > ${today}`);

  const pricingConfigs = await db
    .select()
    .from(pricingConfigTable)
    .orderBy(desc(pricingConfigTable.effectiveFrom));

  const expensesConfigs = await db.select().from(expensesConfigTable);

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

  while (balance >= 0 && enrichedMonths.length < maxMonths) {
    const key = `${year}-${month}`;
    const data = futureByMonth[key] ?? { income: 0, cleaningCosts: 0, reservationCount: 0 };
    const label = new Date(year, month - 1, 1).toLocaleDateString("es-ES", { month: "short", year: "numeric" });
    const periodExpense = getExpenseForMonth(expensesConfigs, year, month);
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
    monthlyExpenses,
    months: enrichedMonths,
    sustainableMonths: enrichedMonths.filter(m => m.hasFunds).length,
    runsOutAt: enrichedMonths.find(m => !m.hasFunds) ?? null,
  });
});

export default router;
