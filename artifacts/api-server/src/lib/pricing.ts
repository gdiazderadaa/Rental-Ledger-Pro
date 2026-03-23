import { db } from "@workspace/db";
import { pricingConfigTable } from "@workspace/db";
import { lte } from "drizzle-orm";

export async function getCleaningCostFromDB(nights: number, year: number): Promise<number> {
  const configs = await db
    .select()
    .from(pricingConfigTable)
    .where(lte(pricingConfigTable.year, year))
    .orderBy(pricingConfigTable.year);

  if (configs.length === 0) {
    return nights < 15 ? 55 : 75;
  }

  const config = configs[configs.length - 1];
  const threshold = config.nightsThreshold;
  return nights < threshold
    ? parseFloat(config.shortStayCost)
    : parseFloat(config.longStayCost);
}

export async function seedDefaultPricing() {
  const existing = await db.select().from(pricingConfigTable);
  if (existing.length > 0) return;

  await db.insert(pricingConfigTable).values([
    { year: 2024, shortStayCost: "50", longStayCost: "70", nightsThreshold: 15 },
    { year: 2025, shortStayCost: "50", longStayCost: "70", nightsThreshold: 15 },
    { year: 2026, shortStayCost: "55", longStayCost: "75", nightsThreshold: 15 },
  ]);
}
