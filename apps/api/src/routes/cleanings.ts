import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { cleaningsTable, insertCleaningSchema, withdrawalsTable, insertWithdrawalSchema, reservationsTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { getCleaningCostFromDB } from "../lib/pricing";

const router: IRouter = Router();
const DEFAULT_CLEANER_NAME = "Nevi";

function mapCleaning(c: typeof cleaningsTable.$inferSelect) {
  return {
    id: c.id,
    date: c.date,
    cost: parseFloat(c.cost),
    cleanerName: c.cleanerName,
    reservationId: c.reservationId,
    paid: c.paid,
    paidAt: c.paidAt,
    notes: c.notes,
    year: c.year,
    month: c.month,
    isCustomPrice: c.isCustomPrice,
    createdAt: c.createdAt,
  };
}

function mapWithdrawal(w: typeof withdrawalsTable.$inferSelect) {
  return {
    id: w.id,
    date: w.date,
    amount: parseFloat(w.amount),
    cleanerName: w.cleanerName,
    notes: w.notes,
    year: w.year,
    month: w.month,
    createdAt: w.createdAt?.toISOString() ?? "",
  };
}

// ─── Cleanings ────────────────────────────────────────────────────────────────

router.get("/cleanings", async (req, res) => {
  const year = req.query.year ? parseInt(req.query.year as string) : undefined;
  const paid = req.query.paid !== undefined ? req.query.paid === "true" : undefined;

  let conditions = [];
  if (year !== undefined) conditions.push(eq(cleaningsTable.year, year));
  if (paid !== undefined) conditions.push(eq(cleaningsTable.paid, paid));

  const rows = await db.select().from(cleaningsTable)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(cleaningsTable.date);

  res.json(rows.map(mapCleaning));
});

router.post("/cleanings", async (req, res) => {
  const parsed = insertCleaningSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid data", details: parsed.error.issues });
    return;
  }

  const data = parsed.data;
  const dateObj = new Date(data.date);
  const year = dateObj.getFullYear();
  const month = dateObj.getMonth() + 1;

  const [row] = await db.insert(cleaningsTable).values({
    ...data,
    cost: data.cost.toString(),
    year,
    month,
    paid: false,
  }).returning();

  res.status(201).json(mapCleaning(row));
});

router.put("/cleanings/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  const parsed = insertCleaningSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid data", details: parsed.error.issues });
    return;
  }

  const data = parsed.data;
  const dateObj = new Date(data.date);
  const year = dateObj.getFullYear();
  const month = dateObj.getMonth() + 1;

  const [row] = await db.update(cleaningsTable).set({
    ...data,
    cost: data.cost.toString(),
    year,
    month,
  }).where(eq(cleaningsTable.id, id)).returning();

  if (!row) {
    res.status(404).json({ error: "Cleaning not found" });
    return;
  }

  // Sync cleaningCost on the linked reservation so P&L stays consistent
  if (row.reservationId) {
    const net = await db.select({
      netAmount: reservationsTable.netAmount,
    }).from(reservationsTable).where(eq(reservationsTable.id, row.reservationId));

    if (net.length > 0) {
      await db.update(reservationsTable)
        .set({ cleaningCost: data.cost.toString() })
        .where(eq(reservationsTable.id, row.reservationId));
    }
  }

  res.json(mapCleaning(row));
});

router.delete("/cleanings/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  await db.delete(cleaningsTable).where(eq(cleaningsTable.id, id));
  res.status(204).send();
});

router.post("/cleanings/:id/pay", async (req, res) => {
  const id = parseInt(req.params.id);
  const [row] = await db.update(cleaningsTable).set({ paid: true, paidAt: new Date() })
    .where(eq(cleaningsTable.id, id)).returning();
  if (!row) { res.status(404).json({ error: "Cleaning not found" }); return; }
  res.json(mapCleaning(row));
});

// ─── Withdrawals ──────────────────────────────────────────────────────────────

router.get("/withdrawals", async (req, res) => {
  const year = req.query.year ? parseInt(req.query.year as string) : undefined;
  const cleanerName = typeof req.query.cleanerName === "string" ? req.query.cleanerName.trim() : "";
  let conditions = [];
  if (year !== undefined) conditions.push(eq(withdrawalsTable.year, year));
  if (cleanerName) conditions.push(eq(withdrawalsTable.cleanerName, cleanerName));

  const rows = await db.select().from(withdrawalsTable)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(withdrawalsTable.date);

  res.json(rows.map(mapWithdrawal));
});

router.post("/withdrawals", async (req, res) => {
  const parsed = insertWithdrawalSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid data", details: parsed.error.issues });
    return;
  }

  const data = parsed.data;
  const dateObj = new Date(data.date);
  const year = dateObj.getFullYear();
  const month = dateObj.getMonth() + 1;

  const [row] = await db.insert(withdrawalsTable).values({
    ...data,
    amount: data.amount.toString(),
    cleanerName: data.cleanerName || DEFAULT_CLEANER_NAME,
    year,
    month,
  }).returning();

  res.status(201).json(mapWithdrawal(row));
});

router.delete("/withdrawals/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  await db.delete(withdrawalsTable).where(eq(withdrawalsTable.id, id));
  res.status(204).send();
});

router.post("/cleanings/backfill", async (_req, res) => {
  const today = new Date().toISOString().split("T")[0];
  const allReservations = await db.select().from(reservationsTable);
  let created = 0;

  for (const r of allReservations) {
    if (r.checkOut >= today) continue;

    // Skip if reservation explicitly has 0 cleaning cost (no cleaning needed)
    if (parseFloat(r.cleaningCost) === 0) continue;

    const existing = await db.select({ id: cleaningsTable.id })
      .from(cleaningsTable)
      .where(eq(cleaningsTable.reservationId, r.id));
    if (existing.length > 0) continue;

    const nights = typeof r.nights === "number" ? r.nights : parseInt(String(r.nights ?? "1"));
    const dateObj = new Date(r.checkOut);
    const year = dateObj.getFullYear();
    const month = dateObj.getMonth() + 1;

    // Use the cost stored on the reservation if available, otherwise use pricing config
    const resCost = parseFloat(r.cleaningCost);
    const cost = resCost > 0 ? resCost : await getCleaningCostFromDB(nights, r.checkOut);

    await db.insert(cleaningsTable).values({
      date: r.checkOut,
      cost: cost.toString(),
      cleanerName: DEFAULT_CLEANER_NAME,
      reservationId: r.id,
      year,
      month,
    });
    created++;
  }

  res.json({ created, message: `Backfill completado: ${created} limpiezas creadas` });
});

export default router;
