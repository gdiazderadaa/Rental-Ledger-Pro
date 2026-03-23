import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { cleaningsTable, insertCleaningSchema } from "@workspace/db";
import { eq, and } from "drizzle-orm";

const router: IRouter = Router();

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
    createdAt: c.createdAt,
  };
}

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
  res.json(mapCleaning(row));
});

router.delete("/cleanings/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  await db.delete(cleaningsTable).where(eq(cleaningsTable.id, id));
  res.status(204).send();
});

router.post("/cleanings/:id/pay", async (req, res) => {
  const id = parseInt(req.params.id);

  const [row] = await db.update(cleaningsTable).set({
    paid: true,
    paidAt: new Date(),
  }).where(eq(cleaningsTable.id, id)).returning();

  if (!row) {
    res.status(404).json({ error: "Cleaning not found" });
    return;
  }
  res.json(mapCleaning(row));
});

export default router;
