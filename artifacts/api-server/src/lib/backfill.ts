import { db } from "@workspace/db";
import { reservationsTable, cleaningsTable } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { logger } from "./logger";
import { getCleaningCostFromDB } from "./pricing";

export async function backfillMissingCleanings() {
  try {
    const today = new Date().toISOString().split("T")[0];
    const allReservations = await db.select().from(reservationsTable);
    let created = 0;
    let corrected = 0;

    for (const r of allReservations) {
      // Solo procesar reservas pasadas (no futuras)
      if (r.checkOut > today) continue;

      const nights = typeof r.nights === "number" ? r.nights : parseInt(String(r.nights ?? "1"));
      const dateObj = new Date(r.checkOut);
      const year = dateObj.getFullYear();
      const month = dateObj.getMonth() + 1;
      const correctCost = await getCleaningCostFromDB(nights, r.checkOut);

      const [existing] = await db
        .select({ id: cleaningsTable.id, cost: cleaningsTable.cost, isCustomPrice: cleaningsTable.isCustomPrice })
        .from(cleaningsTable)
        .where(eq(cleaningsTable.reservationId, r.id));

      if (existing) {
        if (!existing.isCustomPrice && Math.abs(parseFloat(existing.cost) - correctCost) > 0.001) {
          await db
            .update(cleaningsTable)
            .set({ cost: correctCost.toString() })
            .where(eq(cleaningsTable.id, existing.id));
          corrected++;
        }
      } else {
        await db.insert(cleaningsTable).values({
          date: r.checkOut,
          cost: correctCost.toString(),
          reservationId: r.id,
          year,
          month,
        });
        created++;
      }
    }

    if (created > 0 || corrected > 0) {
      logger.info({ created, corrected }, "Backfill limpiezas completado");
    }
  } catch (err) {
    logger.error({ err }, "Error en backfill de limpiezas");
  }
}

export async function backfillFutureCleaningCosts() {
  try {
    const today = new Date().toISOString().split("T")[0];
    const futureReservations = await db.select().from(reservationsTable).where(
      sql`${reservationsTable.checkOut} > ${today}`
    );
    let updated = 0;

    for (const r of futureReservations) {
      const nights = typeof r.nights === "number" ? r.nights : parseInt(String(r.nights ?? "1"));
      const correctCost = await getCleaningCostFromDB(nights, r.checkOut);
      const currentCost = parseFloat(r.cleaningCost);

      if (Math.abs(currentCost - correctCost) > 0.001) {
        await db
          .update(reservationsTable)
          .set({ cleaningCost: correctCost.toString() })
          .where(eq(reservationsTable.id, r.id));
        updated++;
      }
    }

    if (updated > 0) {
      logger.info({ updated }, "Backfill cleaningCost futuro completado");
    }
  } catch (err) {
    logger.error({ err }, "Error en backfill de cleaningCost futuro");
  }
}
