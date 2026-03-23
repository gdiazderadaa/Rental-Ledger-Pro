import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { reservationsTable, insertReservationSchema, cleaningsTable, withdrawalsTable, pricingConfigTable } from "@workspace/db";
import { eq, and, or, sql, desc } from "drizzle-orm";
import { z } from "zod";
import { getCleaningCostFromDB } from "../lib/pricing";

const router: IRouter = Router();

function calcNights(checkIn: string, checkOut: string): number {
  const msPerDay = 1000 * 60 * 60 * 24;
  return Math.round((new Date(checkOut).getTime() - new Date(checkIn).getTime()) / msPerDay);
}

function mapReservation(r: typeof reservationsTable.$inferSelect) {
  return {
    id: r.id,
    platform: r.platform,
    guestName: r.guestName,
    checkIn: r.checkIn,
    checkOut: r.checkOut,
    nights: r.nights,
    grossAmount: parseFloat(r.grossAmount),
    platformFee: parseFloat(r.platformFee),
    netAmount: parseFloat(r.netAmount),
    cleaningCost: parseFloat(r.cleaningCost),
    notes: r.notes,
    year: r.year,
    month: r.month,
    createdAt: r.createdAt,
  };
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
    // Include reservations where check-in OR check-out falls in the requested year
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
  const checkInDate = new Date(data.checkIn);
  const year = checkInDate.getFullYear();
  const month = checkInDate.getMonth() + 1;

  const [row] = await db.insert(reservationsTable).values({
    ...data,
    nights,
    netAmount: netAmount.toString(),
    grossAmount: data.grossAmount.toString(),
    platformFee: platformFee.toString(),
    cleaningCost: data.cleaningCost.toString(),
    year,
    month,
  }).returning();

  await autoCreateCleaning(row.id, row.checkOut, row.nights);

  res.status(201).json(mapReservation(row));
});

router.get("/reservations/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  const [row] = await db.select().from(reservationsTable).where(eq(reservationsTable.id, id));
  if (!row) { res.status(404).json({ error: "Reservation not found" }); return; }
  res.json(mapReservation(row));
});

router.put("/reservations/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  const parsed = insertReservationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid data", details: parsed.error.issues });
    return;
  }

  const data = parsed.data;
  const nights = calcNights(data.checkIn, data.checkOut);
  const platformFee = (data.platform === "private" || data.platform === "own") ? 0 : data.platformFee;
  const netAmount = data.grossAmount - platformFee;
  const checkInDate = new Date(data.checkIn);
  const year = checkInDate.getFullYear();
  const month = checkInDate.getMonth() + 1;

  const [row] = await db.update(reservationsTable).set({
    ...data,
    nights,
    netAmount: netAmount.toString(),
    grossAmount: data.grossAmount.toString(),
    platformFee: data.platformFee.toString(),
    cleaningCost: data.cleaningCost.toString(),
    year,
    month,
  }).where(eq(reservationsTable.id, id)).returning();

  if (!row) { res.status(404).json({ error: "Reservation not found" }); return; }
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

  // Exclude "own" visits from financial income calculations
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

  // Actual cleaning costs from cleaningsTable (source of truth)
  let cleaningRows = await db.select().from(cleaningsTable).where(eq(cleaningsTable.year, year));
  if (ytd) cleaningRows = cleaningRows.filter(c => c.date <= today);
  const totalCleaningCosts = cleaningRows.reduce((s, c) => s + parseFloat(c.cost), 0);

  // Group actual cleanings by month for accurate chart data
  for (const c of cleaningRows) {
    if (!byMonthMap[c.month]) byMonthMap[c.month] = { month: c.month, gross: 0, fees: 0, net: 0, cleaningCosts: 0, reservationCount: 0 };
    byMonthMap[c.month].cleaningCosts += parseFloat(c.cost);
  }

  // Withdrawals filtered by year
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

  // Only count reservations in the requested month/year whose checkout is still in the future
  // (past checkouts = money already in bank balance)
  const reservationRows = await db.select().from(reservationsTable)
    .where(and(eq(reservationsTable.year, year), eq(reservationsTable.month, month)));

  const futureReservations = reservationRows.filter(r => r.checkOut > today);
  const netIncomeThisMonth = futureReservations.reduce((s, r) => s + parseFloat(r.netAmount), 0);

  // Bote pendiente: only cleanings for the selected year minus all withdrawals ever made
  const yearCleanings = await db.select().from(cleaningsTable)
    .where(eq(cleaningsTable.year, year));
  const allWithdrawals = await db.select().from(withdrawalsTable);

  const totalCleaningPot = yearCleanings.reduce((s, c) => s + parseFloat(c.cost), 0);
  const totalWithdrawn = allWithdrawals.reduce((s, w) => s + parseFloat(w.amount), 0);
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

router.post("/runway-forecast", async (req, res) => {
  const parsed = runwayForecastSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Invalid data" }); return; }

  const { currentBankBalance, monthlyExpenses } = parsed.data;
  const today = new Date().toISOString().split("T")[0];
  const currentYear = new Date().getFullYear();

  // Bote pendiente: solo limpiezas del año en curso menos todas las retiradas
  // (igual que la previsión mensual)
  const yearCleaningsForRunway = await db.select().from(cleaningsTable)
    .where(eq(cleaningsTable.year, currentYear));
  const allWithdrawals = await db.select().from(withdrawalsTable);
  const currentPot = yearCleaningsForRunway.reduce((s, c) => s + parseFloat(c.cost), 0);
  const totalWithdrawn = allWithdrawals.reduce((s, w) => s + parseFloat(w.amount), 0);
  const pendingBote = Math.max(0, currentPot - totalWithdrawn);

  // All future reservations (checkout > today)
  const futureRows = await db.select().from(reservationsTable)
    .where(sql`${reservationsTable.checkOut} > ${today}`);

  // Load pricing configs once for in-memory lookup
  const pricingConfigs = await db
    .select()
    .from(pricingConfigTable)
    .orderBy(desc(pricingConfigTable.effectiveFrom));

  function getCleaningCostSync(nights: number, checkoutDate: string): number {
    const config = pricingConfigs.find(c => c.effectiveFrom <= checkoutDate);
    if (!config) return nights < 15 ? 55 : 75;
    return nights < config.nightsThreshold
      ? parseFloat(config.shortStayCost)
      : parseFloat(config.longStayCost);
  }

  const now = new Date();
  let balance = currentBankBalance - pendingBote;

  const months: Array<{
    year: number;
    month: number;
    label: string;
    income: number;
    cleaningCosts: number;
    expenses: number;
    netChange: number;
    runningBalance: number;
    hasFunds: boolean;
    reservationCount: number;
  }> = [];

  const monthNames = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
  let firstNegativeIdx = -1;

  // Always show from current month through December of the current year
  const endMonth = 12;
  const endYear = currentYear;
  const totalMonths = (endYear - now.getFullYear()) * 12 + (endMonth - now.getMonth());

  for (let i = 0; i < totalMonths; i++) {
    const date = new Date(now.getFullYear(), now.getMonth() + i, 1);
    const year = date.getFullYear();
    const month = date.getMonth() + 1;

    const monthRes = futureRows.filter(r => {
      const co = new Date(r.checkOut);
      return co.getFullYear() === year && (co.getMonth() + 1) === month;
    });

    const income = monthRes.reduce((s, r) => s + parseFloat(r.netAmount), 0);
    const cleaningCosts = monthRes.reduce((s, r) => {
      const nights = typeof r.nights === "number" ? r.nights : parseInt(String(r.nights ?? "1"));
      return s + getCleaningCostSync(nights, r.checkOut);
    }, 0);

    const netChange = income - cleaningCosts - monthlyExpenses;
    balance += netChange;

    const hasFunds = balance >= 0;
    if (!hasFunds && firstNegativeIdx === -1) firstNegativeIdx = i;

    months.push({
      year,
      month,
      label: `${monthNames[month - 1]} ${year}`,
      income,
      cleaningCosts,
      expenses: monthlyExpenses,
      netChange,
      runningBalance: balance,
      hasFunds,
      reservationCount: monthRes.length,
    });
  }

  const sustainableMonths = firstNegativeIdx === -1 ? months.length : firstNegativeIdx;
  const runsOutAt = firstNegativeIdx !== -1 ? months[firstNegativeIdx] : null;

  res.json({
    currentBankBalance,
    pendingBote,
    balanceAfterBote: currentBankBalance - pendingBote,
    monthlyExpenses,
    months,
    sustainableMonths,
    runsOutAt,
  });
});

export { autoCreateCleaning };
export default router;
