import { db } from "@workspace/db";
import { taxConfigTable } from "@workspace/db";
import { and, lte, or, isNull } from "drizzle-orm";

export async function getApplicableTaxRate(date: string): Promise<number> {
  const [tax] = await db
    .select()
    .from(taxConfigTable)
    .where(
      and(
        lte(taxConfigTable.effectiveFrom, date),
        or(
          isNull(taxConfigTable.effectiveTo),
          lte(date, taxConfigTable.effectiveTo)
        )
      )
    )
    .orderBy(taxConfigTable.effectiveFrom)
    .limit(1);

  if (!tax) {
    // Default to 24% if no tax config is found
    return 0.24;
  }

  return parseFloat(tax.percentage) / 100;
}
