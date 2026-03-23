import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { pricingConfigTable, insertPricingConfigSchema } from "@workspace/db";
import { eq } from "drizzle-orm";

const router: IRouter = Router();

function mapConfig(c: typeof pricingConfigTable.$inferSelect) {
  return {
    id: c.id,
    year: c.year,
    shortStayCost: parseFloat(c.shortStayCost),
    longStayCost: parseFloat(c.longStayCost),
    nightsThreshold: c.nightsThreshold,
    createdAt: c.createdAt,
  };
}

router.get("/settings/pricing", async (_req, res) => {
  const rows = await db
    .select()
    .from(pricingConfigTable)
    .orderBy(pricingConfigTable.year);
  res.json(rows.map(mapConfig));
});

router.put("/settings/pricing/:year", async (req, res) => {
  const year = parseInt(req.params.year);
  const parsed = insertPricingConfigSchema.safeParse({ ...req.body, year });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const [existing] = await db
    .select({ id: pricingConfigTable.id })
    .from(pricingConfigTable)
    .where(eq(pricingConfigTable.year, year));

  let row;
  if (existing) {
    [row] = await db
      .update(pricingConfigTable)
      .set({
        shortStayCost: data.shortStayCost.toString(),
        longStayCost: data.longStayCost.toString(),
        nightsThreshold: data.nightsThreshold,
      })
      .where(eq(pricingConfigTable.year, year))
      .returning();
  } else {
    [row] = await db
      .insert(pricingConfigTable)
      .values({
        year: data.year,
        shortStayCost: data.shortStayCost.toString(),
        longStayCost: data.longStayCost.toString(),
        nightsThreshold: data.nightsThreshold,
      })
      .returning();
  }

  res.json(mapConfig(row));
});

router.delete("/settings/pricing/:year", async (req, res) => {
  const year = parseInt(req.params.year);
  await db.delete(pricingConfigTable).where(eq(pricingConfigTable.year, year));
  res.status(204).send();
});

export default router;
