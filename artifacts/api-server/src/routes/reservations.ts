import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { reservationsTable, insertReservationSchema } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { z } from "zod";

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

router.get("/reservations", async (req, res) => {
  const year = req.query.year ? parseInt(req.query.year as string) : undefined;
  const platform = req.query.platform as string | undefined;

  let conditions = [];
  if (year) conditions.push(eq(reservationsTable.year, year));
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
  const netAmount = data.grossAmount - data.platformFee;
  const checkInDate = new Date(data.checkIn);
  const year = checkInDate.getFullYear();
  const month = checkInDate.getMonth() + 1;

  const [row] = await db.insert(reservationsTable).values({
    ...data,
    nights,
    netAmount: netAmount.toString(),
    grossAmount: data.grossAmount.toString(),
    platformFee: data.platformFee.toString(),
    cleaningCost: data.cleaningCost.toString(),
    year,
    month,
  }).returning();

  res.status(201).json(mapReservation(row));
});

router.get("/reservations/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  const [row] = await db.select().from(reservationsTable).where(eq(reservationsTable.id, id));
  if (!row) {
    res.status(404).json({ error: "Reservation not found" });
    return;
  }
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
  const netAmount = data.grossAmount - data.platformFee;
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

  if (!row) {
    res.status(404).json({ error: "Reservation not found" });
    return;
  }
  res.json(mapReservation(row));
});

router.delete("/reservations/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  await db.delete(reservationsTable).where(eq(reservationsTable.id, id));
  res.status(204).send();
});

const summaryQuerySchema = z.object({
  year: z.coerce.number().optional(),
});

router.get("/summary/:year", async (req, res) => {
  const year = parseInt(req.params.year);
  const rows = await db.select().from(reservationsTable).where(eq(reservationsTable.year, year));

  const byPlatform: Record<string, { gross: number; fees: number; net: number; count: number }> = {};
  const byMonthMap: Record<number, { month: number; gross: number; fees: number; net: number; cleaningCosts: number; reservationCount: number }> = {};

  let totalGross = 0, totalFees = 0, totalNet = 0, totalCleaningCosts = 0;

  for (const r of rows) {
    const gross = parseFloat(r.grossAmount);
    const fees = parseFloat(r.platformFee);
    const net = parseFloat(r.netAmount);
    const cleaning = parseFloat(r.cleaningCost);

    totalGross += gross;
    totalFees += fees;
    totalNet += net;
    totalCleaningCosts += cleaning;

    if (!byPlatform[r.platform]) byPlatform[r.platform] = { gross: 0, fees: 0, net: 0, count: 0 };
    byPlatform[r.platform].gross += gross;
    byPlatform[r.platform].fees += fees;
    byPlatform[r.platform].net += net;
    byPlatform[r.platform].count += 1;

    if (!byMonthMap[r.month]) byMonthMap[r.month] = { month: r.month, gross: 0, fees: 0, net: 0, cleaningCosts: 0, reservationCount: 0 };
    byMonthMap[r.month].gross += gross;
    byMonthMap[r.month].fees += fees;
    byMonthMap[r.month].net += net;
    byMonthMap[r.month].cleaningCosts += cleaning;
    byMonthMap[r.month].reservationCount += 1;
  }

  const { cleaningsTable } = await import("@workspace/db");
  const cleaningRows = await db.select().from(cleaningsTable).where(eq(cleaningsTable.year, year));
  let totalCleaningPaid = 0, totalCleaningPending = 0;
  for (const c of cleaningRows) {
    const cost = parseFloat(c.cost);
    if (c.paid) totalCleaningPaid += cost; else totalCleaningPending += cost;
  }

  res.json({
    year,
    totalGross,
    totalPlatformFees: totalFees,
    totalNet,
    totalCleaningCosts,
    totalCleaningPaid,
    totalCleaningPending,
    reservationCount: rows.length,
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
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid data" });
    return;
  }

  const { currentBankBalance, year, month } = parsed.data;
  const { cleaningsTable } = await import("@workspace/db");

  const reservationRows = await db.select().from(reservationsTable)
    .where(and(eq(reservationsTable.year, year), eq(reservationsTable.month, month)));

  const cleaningRows = await db.select().from(cleaningsTable)
    .where(and(eq(cleaningsTable.paid, false)));

  let netIncomeThisMonth = 0;
  for (const r of reservationRows) {
    netIncomeThisMonth += parseFloat(r.netAmount);
  }

  let pendingCleaningCosts = 0;
  for (const c of cleaningRows) {
    pendingCleaningCosts += parseFloat(c.cost);
  }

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
    details: `Saldo actual: ${currentBankBalance.toFixed(2)}€ + Ingresos netos del mes: ${netIncomeThisMonth.toFixed(2)}€ - Limpiezas pendientes: ${pendingCleaningCosts.toFixed(2)}€ = ${projectedBalance.toFixed(2)}€`,
  });
});

export default router;
