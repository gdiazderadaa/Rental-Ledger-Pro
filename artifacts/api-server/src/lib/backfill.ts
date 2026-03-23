import { db } from "@workspace/db";
import { reservationsTable, cleaningsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { logger } from "./logger";

const CLEANING_COST_SHORT = 55;
const CLEANING_COST_LONG = 75;
const LONG_STAY_THRESHOLD = 15;

export async function backfillMissingCleanings() {
  try {
    const today = new Date().toISOString().split("T")[0];
    const allReservations = await db.select().from(reservationsTable);
    let created = 0;

    for (const r of allReservations) {
      if (r.checkOut >= today) continue;

      const existing = await db.select({ id: cleaningsTable.id })
        .from(cleaningsTable)
        .where(eq(cleaningsTable.reservationId, r.id));
      if (existing.length > 0) continue;

      const nights = typeof r.nights === "number" ? r.nights : parseInt(String(r.nights ?? "1"));
      const cost = nights < LONG_STAY_THRESHOLD ? CLEANING_COST_SHORT : CLEANING_COST_LONG;
      const dateObj = new Date(r.checkOut);
      const year = dateObj.getFullYear();
      const month = dateObj.getMonth() + 1;

      await db.insert(cleaningsTable).values({
        date: r.checkOut,
        cost: cost.toString(),
        reservationId: r.id,
        year,
        month,
      });
      created++;
    }

    if (created > 0) {
      logger.info({ created }, "Backfill: limpiezas creadas para reservas pasadas");
    }
  } catch (err) {
    logger.error({ err }, "Backfill: error al crear limpiezas");
  }
}
