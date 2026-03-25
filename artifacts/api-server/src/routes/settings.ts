import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { pricingConfigTable, insertPricingConfigSchema, appSettingsTable, updateAppSettingsSchema, expensesConfigTable, insertExpensesConfigSchema } from "@workspace/db";
import { eq } from "drizzle-orm";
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

router.get("/settings/app", async (_req, res) => {
  let [row] = await db.select().from(appSettingsTable).limit(1);
  if (!row) {
    [row] = await db.insert(appSettingsTable).values({ monthlyExpenses: "670" }).returning();
  }
  res.json({ monthlyExpenses: parseFloat(row.monthlyExpenses) });
});

router.put("/settings/app", async (req, res) => {
  const parsed = updateAppSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  let [row] = await db.select().from(appSettingsTable).limit(1);
  if (!row) {
    [row] = await db.insert(appSettingsTable).values({ monthlyExpenses: parsed.data.monthlyExpenses.toString() }).returning();
  } else {
    [row] = await db.update(appSettingsTable)
      .set({ monthlyExpenses: parsed.data.monthlyExpenses.toString() })
      .where(eq(appSettingsTable.id, row.id))
      .returning();
  }
  res.json({ monthlyExpenses: parseFloat(row.monthlyExpenses) });
});

export default router;
