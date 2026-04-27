import { db } from "@workspace/db";
import { pricingConfigTable } from "@workspace/db";
import { lte } from "drizzle-orm";
import { desc } from "drizzle-orm";

export async function getCleaningCostFromDB(nights: number, checkoutDate: string): Promise<number> {
  const [config] = await db
    .select()
    .from(pricingConfigTable)
    .where(lte(pricingConfigTable.effectiveFrom, checkoutDate))
    .orderBy(desc(pricingConfigTable.effectiveFrom))
    .limit(1);

  if (!config) {
    return nights < 15 ? 55 : 75;
  }

  const threshold = config.nightsThreshold;
  return nights < threshold
    ? parseFloat(config.shortStayCost)
    : parseFloat(config.longStayCost);
}

export async function seedDefaultPricing() {
  const existing = await db.select().from(pricingConfigTable);
  if (existing.length > 0) return;

  await db.insert(pricingConfigTable).values([
    { effectiveFrom: "2024-01-01", shortStayCost: "50", longStayCost: "70", nightsThreshold: 15 },
    { effectiveFrom: "2025-01-01", shortStayCost: "50", longStayCost: "70", nightsThreshold: 15 },
    { effectiveFrom: "2026-01-01", shortStayCost: "55", longStayCost: "75", nightsThreshold: 15 },
  ]);
}
