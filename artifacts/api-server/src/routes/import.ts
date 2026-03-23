import { Router, type IRouter } from "express";
import multer from "multer";
import XLSX from "xlsx";
import { db } from "@workspace/db";
import { reservationsTable, cleaningsTable, withdrawalsTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";

const router: IRouter = Router();
const upload = multer({ storage: multer.memoryStorage() });

const CLEANING_COST_SHORT = 55;
const CLEANING_COST_LONG = 75;
const LONG_STAY_THRESHOLD = 15;

function excelDateToISO(serial: number): string {
  const utcDays = serial - 25569;
  const utcMs = utcDays * 86400 * 1000;
  const date = new Date(utcMs);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function normalizePlatform(raw: string): "booking" | "airbnb" | "private" | null {
  const s = (raw || "").toLowerCase().trim();
  if (s === "booking") return "booking";
  if (s === "airbnb") return "airbnb";
  if (s === "privado" || s === "private") return "private";
  return null;
}

async function autoCreateCleaning(reservationId: number, checkOut: string, nights: number, cleaningCost?: number) {
  const today = new Date().toISOString().split("T")[0];
  if (checkOut > today) return;

  const existing = await db.select({ id: cleaningsTable.id })
    .from(cleaningsTable)
    .where(eq(cleaningsTable.reservationId, reservationId));
  if (existing.length > 0) return;

  // Use provided cost from Excel; if not provided or 0, use pricing defaults
  const cost = (cleaningCost != null && cleaningCost > 0)
    ? cleaningCost
    : (nights < LONG_STAY_THRESHOLD ? CLEANING_COST_SHORT : CLEANING_COST_LONG);

  const dateObj = new Date(checkOut);
  const year = dateObj.getFullYear();
  const month = dateObj.getMonth() + 1;

  await db.insert(cleaningsTable).values({
    date: checkOut,
    cost: cost.toString(),
    reservationId,
    year,
    month,
    paid: false,
  });
}

router.post("/import/excel", upload.single("file"), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: "No file uploaded" });
    return;
  }

  const workbook = XLSX.read(req.file.buffer, { type: "buffer" });

  const results = {
    reservationsImported: 0,
    reservationsSkipped: 0,
    withdrawalsImported: 0,
    withdrawalsSkipped: 0,
    errors: [] as string[],
  };

  const reservationSheets = workbook.SheetNames.filter(
    (n) => !n.toLowerCase().includes("limpieza") && !n.toLowerCase().includes("totales")
  );
  const withdrawalSheets = workbook.SheetNames.filter(
    (n) => n.toLowerCase().includes("limpieza")
  );

  for (const sheetName of reservationSheets) {
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null }) as (string | number | null)[][];

    if (rows.length < 2) continue;

    const headerRow = rows[0].map((h) => String(h ?? "").toLowerCase().trim());

    const colIdx = {
      platform: headerRow.findIndex((h) => h.includes("plataforma")),
      guest: headerRow.findIndex((h) => h.includes("nombre") || h.includes("hu")),
      checkIn: headerRow.findIndex((h) => h.includes("entrada")),
      checkOut: headerRow.findIndex((h) => h.includes("salida")),
      nights: headerRow.findIndex((h) => h === "noches"),
      price: headerRow.findIndex((h) => h === "precio"),
      fee: headerRow.findIndex((h) => h.includes("iva")),
      net: headerRow.findIndex((h) => h.includes("neto")),
      cleaning: headerRow.findIndex((h) => h.includes("limpieza")),
    };

    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      if (!row || !row[colIdx.platform]) continue;

      const platformRaw = String(row[colIdx.platform] ?? "");
      const platform = normalizePlatform(platformRaw);
      if (!platform) {
        results.reservationsSkipped++;
        continue;
      }

      const guestName = String(row[colIdx.guest] ?? "").trim();
      if (!guestName) {
        results.reservationsSkipped++;
        continue;
      }

      const checkInSerial = row[colIdx.checkIn];
      const checkOutSerial = row[colIdx.checkOut];
      if (typeof checkInSerial !== "number" || typeof checkOutSerial !== "number") {
        results.errors.push(`Fila ${i + 1} (${sheetName}): fechas inválidas`);
        results.reservationsSkipped++;
        continue;
      }

      const checkIn = excelDateToISO(checkInSerial);
      const checkOut = excelDateToISO(checkOutSerial);
      const nights = Math.max(1, Math.round((checkOutSerial - checkInSerial)));
      const grossAmount = typeof row[colIdx.price] === "number" ? (row[colIdx.price] as number) : 0;
      // "Privado" with 0 income = owner visit (visita propia)
      const effectivePlatform = (platform === "private" && grossAmount === 0) ? "own" : platform;
      const rawFee = typeof row[colIdx.fee] === "number" ? (row[colIdx.fee] as number) : 0;
      const platformFee = effectivePlatform === "private" ? 0 : rawFee;
      const netAmount = grossAmount - platformFee;
      const rawCleaning = typeof row[colIdx.cleaning] === "number" ? (row[colIdx.cleaning] as number) : 0;
      const cleaningCost = rawCleaning > 0 ? rawCleaning : (nights < 15 ? 55 : 75);
      const checkInDate = new Date(checkIn);
      const year = checkInDate.getUTCFullYear();
      const month = checkInDate.getUTCMonth() + 1;

      try {
        // Skip if already exists (same guest, dates and platform)
        const existing = await db.select({ id: reservationsTable.id })
          .from(reservationsTable)
          .where(
            and(
              eq(reservationsTable.guestName, guestName),
              eq(reservationsTable.checkIn, checkIn),
              eq(reservationsTable.checkOut, checkOut),
              eq(reservationsTable.platform, effectivePlatform)
            )
          );

        if (existing.length > 0) {
          results.reservationsSkipped++;
          continue;
        }

        const [inserted] = await db.insert(reservationsTable).values({
          platform: effectivePlatform,
          guestName,
          checkIn,
          checkOut,
          nights,
          grossAmount: grossAmount.toString(),
          platformFee: platformFee.toString(),
          netAmount: netAmount.toString(),
          cleaningCost: cleaningCost.toString(),
          year,
          month,
        }).returning();

        await autoCreateCleaning(inserted.id, inserted.checkOut, inserted.nights, cleaningCost);
        results.reservationsImported++;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        results.errors.push(`Fila ${i + 1} (${sheetName}): ${msg}`);
        results.reservationsSkipped++;
      }
    }
  }

  // Import withdrawals from "XXXX Limpieza" sheets
  for (const sheetName of withdrawalSheets) {
    // Extract year from sheet name e.g. "2025 Limpieza" -> 2025
    const yearMatch = sheetName.match(/(\d{4})/);
    if (!yearMatch) continue;
    const year = parseInt(yearMatch[1]);

    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null }) as (string | number | null)[][];

    // Find date and amount column indices from header
    if (rows.length < 2) continue;
    const header = rows[0].map((h) => String(h ?? "").toLowerCase().trim());
    const dateCol = header.findIndex((h) => h.includes("fecha") || h.includes("date"));
    const amountCol = header.findIndex((h) => h.includes("retirado") || h.includes("importe") || h.includes("cantidad") || h.includes("amount"));

    if (dateCol === -1 || amountCol === -1) continue;

    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      const rawDate = row[dateCol];
      const rawAmount = row[amountCol];

      if (rawDate === null || rawAmount === null) continue;
      if (typeof rawDate !== "number" || typeof rawAmount !== "number") continue;
      if (rawAmount <= 0) continue;

      const date = excelDateToISO(rawDate);
      const dateObj = new Date(date);
      const month = dateObj.getUTCMonth() + 1;

      try {
        // Skip if same date and amount already exists
        const existing = await db.select({ id: withdrawalsTable.id })
          .from(withdrawalsTable)
          .where(and(
            eq(withdrawalsTable.date, date),
            eq(withdrawalsTable.year, year)
          ));

        if (existing.length > 0) {
          results.withdrawalsSkipped++;
          continue;
        }

        await db.insert(withdrawalsTable).values({
          date,
          amount: rawAmount.toString(),
          year,
          month,
        });
        results.withdrawalsImported++;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        results.errors.push(`Retirada fila ${i + 1} (${sheetName}): ${msg}`);
        results.withdrawalsSkipped++;
      }
    }
  }

  const parts = [];
  if (results.reservationsImported > 0 || results.reservationsSkipped > 0)
    parts.push(`${results.reservationsImported} reservas importadas, ${results.reservationsSkipped} omitidas`);
  if (results.withdrawalsImported > 0 || results.withdrawalsSkipped > 0)
    parts.push(`${results.withdrawalsImported} retiradas importadas, ${results.withdrawalsSkipped} omitidas`);

  res.json({
    success: true,
    message: `Importación completada: ${parts.join(" · ")}.`,
    ...results,
  });
});

export default router;
