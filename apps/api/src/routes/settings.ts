import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import {
  pricingConfigTable,
  insertPricingConfigSchema,
  expensesConfigTable,
  insertExpensesConfigSchema,
  oneOffExpensesTable,
  insertOneOffExpenseSchema,
  taxConfigTable,
  insertTaxConfigSchema,
} from "@workspace/db";
import { eq, and, lte, or, isNull } from "drizzle-orm";
import { asc } from "drizzle-orm";

const router: IRouter = Router();

function mapConfig(c: typeof pricingConfigTable.$inferSelect) {
  return {
    id: c.id,
    effectiveFrom: c.effectiveFrom,
    shortStayCost: parseFloat(c.shortStayCost),
    longStayCost: parseFloat(c.longStayCost),
    nightsThreshold: c.nightsThreshold,
    createdAt: c.createdAt,
  };
}

function mapExpensesConfig(c: typeof expensesConfigTable.$inferSelect) {
  return {
    id: c.id,
    effectiveFrom: c.effectiveFrom,
    monthlyAmount: parseFloat(c.monthlyAmount),
    createdAt: c.createdAt,
  };
}

function mapOneOffExpense(e: typeof oneOffExpensesTable.$inferSelect) {
  return {
    id: e.id,
    date: e.date,
    amount: parseFloat(e.amount),
    concept: e.concept,
    notes: e.notes,
    year: e.year,
    month: e.month,
    createdAt: e.createdAt,
  };
}

function mapTaxConfig(t: typeof taxConfigTable.$inferSelect) {
  return {
    id: t.id,
    concept: t.concept,
    percentage: parseFloat(t.percentage),
    effectiveFrom: t.effectiveFrom,
    effectiveTo: t.effectiveTo,
    createdAt: t.createdAt,
  };
}

router.get("/settings/pricing", async (_req, res) => {
  const rows = await db
    .select()
    .from(pricingConfigTable)
    .orderBy(asc(pricingConfigTable.effectiveFrom));
  res.json(rows.map(mapConfig));
});

router.post("/settings/pricing", async (req, res) => {
  const parsed = insertPricingConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const [existing] = await db
    .select({ id: pricingConfigTable.id })
    .from(pricingConfigTable)
    .where(eq(pricingConfigTable.effectiveFrom, data.effectiveFrom));

  if (existing) {
    res.status(409).json({ error: "Ya existe una tarifa para esa fecha" });
    return;
  }

  const [row] = await db
    .insert(pricingConfigTable)
    .values({
      effectiveFrom: data.effectiveFrom,
      shortStayCost: data.shortStayCost.toString(),
      longStayCost: data.longStayCost.toString(),
      nightsThreshold: data.nightsThreshold,
    })
    .returning();

  res.status(201).json(mapConfig(row));
});

router.put("/settings/pricing/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  const parsed = insertPricingConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const [row] = await db
    .update(pricingConfigTable)
    .set({
      effectiveFrom: data.effectiveFrom,
      shortStayCost: data.shortStayCost.toString(),
      longStayCost: data.longStayCost.toString(),
      nightsThreshold: data.nightsThreshold,
    })
    .where(eq(pricingConfigTable.id, id))
    .returning();

  if (!row) {
    res.status(404).json({ error: "Tarifa no encontrada" });
    return;
  }

  res.json(mapConfig(row));
});

router.delete("/settings/pricing/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  await db.delete(pricingConfigTable).where(eq(pricingConfigTable.id, id));
  res.status(204).send();
});

router.get("/settings/expenses", async (_req, res) => {
  const rows = await db
    .select()
    .from(expensesConfigTable)
    .orderBy(asc(expensesConfigTable.effectiveFrom));
  res.json(rows.map(mapExpensesConfig));
});

router.post("/settings/expenses", async (req, res) => {
  const parsed = insertExpensesConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const [existing] = await db
    .select({ id: expensesConfigTable.id })
    .from(expensesConfigTable)
    .where(eq(expensesConfigTable.effectiveFrom, data.effectiveFrom));

  if (existing) {
    res.status(409).json({ error: "Ya existe una configuración de gastos para esa fecha" });
    return;
  }

  const [row] = await db
    .insert(expensesConfigTable)
    .values({
      effectiveFrom: data.effectiveFrom,
      monthlyAmount: data.monthlyAmount.toString(),
    })
    .returning();

  res.status(201).json(mapExpensesConfig(row));
});

router.put("/settings/expenses/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  const parsed = insertExpensesConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const [row] = await db
    .update(expensesConfigTable)
    .set({
      effectiveFrom: data.effectiveFrom,
      monthlyAmount: data.monthlyAmount.toString(),
    })
    .where(eq(expensesConfigTable.id, id))
    .returning();

  if (!row) {
    res.status(404).json({ error: "Configuración de gastos no encontrada" });
    return;
  }

  res.json(mapExpensesConfig(row));
});

router.delete("/settings/expenses/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  await db.delete(expensesConfigTable).where(eq(expensesConfigTable.id, id));
  res.status(204).send();
});

router.get("/expenses/one-off", async (req, res) => {
  const year = req.query.year ? parseInt(req.query.year as string) : undefined;

  const rows = await db
    .select()
    .from(oneOffExpensesTable)
    .where(year ? eq(oneOffExpensesTable.year, year) : undefined)
    .orderBy(asc(oneOffExpensesTable.date), asc(oneOffExpensesTable.id));

  res.json(rows.map(mapOneOffExpense));
});

router.post("/expenses/one-off", async (req, res) => {
  const parsed = insertOneOffExpenseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const dateObj = new Date(data.date);
  const year = dateObj.getFullYear();
  const month = dateObj.getMonth() + 1;

  const [row] = await db
    .insert(oneOffExpensesTable)
    .values({
      date: data.date,
      amount: data.amount.toString(),
      concept: data.concept,
      notes: data.notes ?? null,
      year,
      month,
    })
    .returning();

  res.status(201).json(mapOneOffExpense(row));
});

router.put("/expenses/one-off/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  const parsed = insertOneOffExpenseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const dateObj = new Date(data.date);
  const year = dateObj.getFullYear();
  const month = dateObj.getMonth() + 1;

  const [row] = await db
    .update(oneOffExpensesTable)
    .set({
      date: data.date,
      amount: data.amount.toString(),
      concept: data.concept,
      notes: data.notes ?? null,
      year,
      month,
    })
    .where(eq(oneOffExpensesTable.id, id))
    .returning();

  if (!row) {
    res.status(404).json({ error: "Gasto puntual no encontrado" });
    return;
  }

  res.json(mapOneOffExpense(row));
});

router.delete("/expenses/one-off/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  await db.delete(oneOffExpensesTable).where(eq(oneOffExpensesTable.id, id));
  res.status(204).send();
});

// Tax Config CRUD
router.get("/settings/taxes", async (_req, res) => {
  const rows = await db
    .select()
    .from(taxConfigTable)
    .orderBy(asc(taxConfigTable.effectiveFrom));
  res.json(rows.map(mapTaxConfig));
});

router.post("/settings/taxes", async (req, res) => {
  const parsed = insertTaxConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const [row] = await db
    .insert(taxConfigTable)
    .values({
      concept: data.concept,
      percentage: data.percentage.toString(),
      effectiveFrom: data.effectiveFrom,
      effectiveTo: data.effectiveTo ?? null,
    })
    .returning();

  res.status(201).json(mapTaxConfig(row));
});

router.put("/settings/taxes/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  const parsed = insertTaxConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const [row] = await db
    .update(taxConfigTable)
    .set({
      concept: data.concept,
      percentage: data.percentage.toString(),
      effectiveFrom: data.effectiveFrom,
      effectiveTo: data.effectiveTo ?? null,
    })
    .where(eq(taxConfigTable.id, id))
    .returning();

  if (!row) {
    res.status(404).json({ error: "Configuración de impuesto no encontrada" });
    return;
  }

  res.json(mapTaxConfig(row));
});

router.delete("/settings/taxes/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  await db.delete(taxConfigTable).where(eq(taxConfigTable.id, id));
  res.status(204).send();
});

export default router;
