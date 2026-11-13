import { db } from "@workspace/db";
import { taxConfigTable } from "@workspace/db";
import { and, desc, eq, gte, isNull, lte, or } from "@workspace/db";

export async function getApplicableTaxRate(
  date: string,
  taxType: "irnr" | "output_vat" = "irnr",
): Promise<number> {
  const [tax] = await db
    .select()
    .from(taxConfigTable)
    .where(
      and(
        eq(taxConfigTable.taxType, taxType),
        lte(taxConfigTable.effectiveFrom, date),
        or(
          isNull(taxConfigTable.effectiveTo),
          gte(taxConfigTable.effectiveTo, date)
        )
      )
    )
    .orderBy(desc(taxConfigTable.effectiveFrom))
    .limit(1);

  if (!tax) {
    return taxType === "irnr" ? 0.24 : 0;
  }

  return parseFloat(tax.percentage) / 100;
}
