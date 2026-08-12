import { Router, type IRouter } from "express";
import multer from "multer";
import XLSX from "xlsx";
import { randomUUID } from "node:crypto";
import { db } from "@workspace/db";
import { reservationsTable, cleaningsTable, withdrawalsTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";

const router: IRouter = Router();
const upload = multer({ storage: multer.memoryStorage() });

const CLEANING_COST_SHORT = 55;
const CLEANING_COST_LONG = 75;
const LONG_STAY_THRESHOLD = 15;
const DEFAULT_CLEANER_NAME = "Nevi";
const PREVIEW_TTL_MS = 15 * 60 * 1000;
const IMPORT_VAT_RATE = 0.24;

type Platform = "booking" | "airbnb" | "private" | "own";

interface ParsedReservation {
  platform: Platform;
  guestName: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  guestsCount: number;
  childrenCount: number;
  babiesCount: number;
  grossAmount: number;
  platformFee: number;
  netAmount: number;
  cleaningCost: number;
  year: number;
  month: number;
  source: string;
}

interface ParsedWithdrawal {
  date: string;
  amount: number;
  year: number;
  month: number;
  source: string;
}

interface ParsedImportPayload {
  reservations: ParsedReservation[];
  withdrawals: ParsedWithdrawal[];
  reservationsSkipped: number;
  withdrawalsSkipped: number;
  errors: string[];
}

interface PreviewEntry {
  createdAt: number;
  payload: ParsedImportPayload;
}

const previewStore = new Map<string, PreviewEntry>();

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

function normalizeHeader(value: unknown): string {
  let s = String(value ?? "").trim();
  if (/[ÃÂ]/.test(s)) {
    try {
      s = Buffer.from(s, "latin1").toString("utf8");
    } catch {
      // Keep original value if conversion fails.
    }
  }

  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[º°]/g, "o")
    .replace(/[ª]/g, "a")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeImportedText(value: unknown): string {
  let s = String(value ?? "").trim().replace(/\u00A0/g, " ");
  if (/[ÃÂ]/.test(s)) {
    try {
      s = Buffer.from(s, "latin1").toString("utf8");
    } catch {
      // Keep original value if conversion fails.
    }
  }
  return s;
}

function findHeaderIndex(headerRow: string[], keywords: string[]): number {
  const normalizedKeywords = keywords.map((keyword) => normalizeHeader(keyword)).filter(Boolean);
  return headerRow.findIndex((h) => normalizedKeywords.some((keyword) => h.includes(keyword)));
}

function parseDateValue(value: unknown, order: "dmy" | "mdy" = "dmy"): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    // Excel serial dates for modern reservations are large values.
    // This avoids treating fields like adults/nights as dates (e.g. 2 -> 1899-12-31).
    if (value < 20000 || value > 80000) return null;
    return excelDateToISO(value);
  }

  if (typeof value !== "string") return null;
  const raw = value.trim().replace(/\u00A0/g, " ");
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;

  const dateMatch = raw.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/);
  if (dateMatch) {
    const first = Number(dateMatch[1]);
    const second = Number(dateMatch[2]);
    const yearRaw = Number(dateMatch[3]);
    const year = yearRaw < 100 ? 2000 + yearRaw : yearRaw;
    const month = order === "mdy" ? first : second;
    const day = order === "mdy" ? second : first;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }

  const slashMatch = raw.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (slashMatch) {
    const year = Number(slashMatch[1]);
    const month = Number(slashMatch[2]);
    const day = Number(slashMatch[3]);
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function parseReservationDatesWithNights(
  checkInValue: unknown,
  checkOutValue: unknown,
  nightsValue: number | null,
  platform: Platform
): { checkIn: string; checkOut: string; nights: number; warning: string | null } | null {
  const checkInDmy = parseDateValue(checkInValue, "dmy");
  const checkOutDmy = parseDateValue(checkOutValue, "dmy");
  if (!checkInDmy || !checkOutDmy) return null;

  const importedNights = nightsValue != null && nightsValue > 0 ? Math.round(nightsValue) : null;
  const dmyNights = nightsBetween(checkInDmy, checkOutDmy);

  if (importedNights == null) {
    return {
      checkIn: checkInDmy,
      checkOut: checkOutDmy,
      nights: dmyNights,
      warning: null,
    };
  }

  if (dmyNights === importedNights) {
    return {
      checkIn: checkInDmy,
      checkOut: checkOutDmy,
      nights: importedNights,
      warning: null,
    };
  }

  const checkInMdy = parseDateValue(checkInValue, "mdy");
  const checkOutMdy = parseDateValue(checkOutValue, "mdy");
  if (checkInMdy && checkOutMdy) {
    const mdyNights = nightsBetween(checkInMdy, checkOutMdy);
    if (mdyNights === importedNights) {
      return {
        checkIn: checkInMdy,
        checkOut: checkOutMdy,
        nights: importedNights,
        warning: `fechas corregidas usando el orden mm/dd/yyyy`,
      };
    }
  }

  return null;
}

function findRowDatePairMatchingNights(
  row: (string | number | null)[],
  importedNights: number
): { checkIn: string; checkOut: string; warning: string } | null {
  const dateCandidatesDmy: string[] = [];
  const dateCandidatesMdy: string[] = [];

  for (const cell of row) {
    const dmy = parseDateValue(cell, "dmy");
    if (dmy) dateCandidatesDmy.push(dmy);
    const mdy = parseDateValue(cell, "mdy");
    if (mdy) dateCandidatesMdy.push(mdy);
  }

  const isReasonableReservationDate = (isoDate: string) => {
    const year = Number(isoDate.slice(0, 4));
    return Number.isFinite(year) && year >= 2000 && year <= 2100;
  };

  const tryCandidates = (candidates: string[], orderLabel: "dd/mm/yyyy" | "mm/dd/yyyy") => {
    for (let i = 0; i < candidates.length; i++) {
      for (let j = 0; j < candidates.length; j++) {
        if (i === j) continue;
        const checkIn = candidates[i];
        const checkOut = candidates[j];
        if (!isReasonableReservationDate(checkIn) || !isReasonableReservationDate(checkOut)) continue;
        if (checkOut <= checkIn) continue;
        const diff = nightsBetween(checkIn, checkOut);
        if (diff === importedNights) {
          return {
            checkIn,
            checkOut,
            warning: `fechas inferidas por validación de noches (${orderLabel})`,
          };
        }
      }
    }
    return null;
  };

  return (
    tryCandidates(dateCandidatesDmy, "dd/mm/yyyy") ||
    tryCandidates(dateCandidatesMdy, "mm/dd/yyyy") ||
    null
  );
}

function parseAmountValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;

  const raw = value.trim();
  if (!raw) return null;

  // Avoid parsing date-like values (e.g. "14/08/2026") as currency amounts.
  if (/^\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}$/.test(raw)) return null;

  let normalized = raw.replace(/[^\d.,-]/g, "");
  if (!normalized) return null;

  const lastComma = normalized.lastIndexOf(",");
  const lastDot = normalized.lastIndexOf(".");

  if (lastComma !== -1 && lastDot !== -1) {
    if (lastComma > lastDot) {
      normalized = normalized.replace(/\./g, "").replace(/,/g, ".");
    } else {
      normalized = normalized.replace(/,/g, "");
    }
  } else if (lastComma !== -1) {
    normalized = normalized.replace(/,/g, ".");
  }

  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseWholeCount(value: unknown, fallback: number): number {
  const parsed = parseAmountValue(value);
  if (parsed == null || !Number.isFinite(parsed)) return fallback;
  return Math.max(0, Math.round(parsed));
}

function nightsBetween(checkInISO: string, checkOutISO: string): number {
  const checkIn = new Date(`${checkInISO}T00:00:00Z`);
  const checkOut = new Date(`${checkOutISO}T00:00:00Z`);
  const diff = Math.round((checkOut.getTime() - checkIn.getTime()) / (1000 * 60 * 60 * 24));
  return Math.max(1, diff);
}

function validateReservationDates(checkIn: string, checkOut: string, nights: number) {
  const computedNights = nightsBetween(checkIn, checkOut);
  if (computedNights !== nights) {
    return `las fechas no coinciden con ${nights} noches (calculadas: ${computedNights})`;
  }
  return null;
}

function detectDefaultPlatform(sheetName: string, fileName: string, headerRow: string[]): "airbnb" | null {
  const source = `${sheetName} ${fileName}`.toLowerCase();
  if (source.includes("airbnb")) return "airbnb";
  const hasConfirmationCode = headerRow.some((h) => h.includes("confirmation code") || h.includes("codigo de confirmacion"));
  const hasCheckIn = headerRow.some((h) => h.includes("check in") || h.includes("entrada") || h.includes("fecha de inicio"));
  const hasCheckOut = headerRow.some((h) => h.includes("check out") || h.includes("salida") || h.includes("fecha de finalizacion"));
  if (hasConfirmationCode && hasCheckIn && hasCheckOut) return "airbnb";

  const looksLikeAirbnb =
    hasConfirmationCode ||
    (headerRow.some((h) => h.includes("guest") || h.includes("huesped") || h.includes("nombre de la persona")) && hasCheckIn && hasCheckOut);
  return looksLikeAirbnb ? "airbnb" : null;
}

function isBusinessDay(date: Date) {
  const day = date.getUTCDay();
  return day !== 0 && day !== 6;
}

function nextBusinessDay(date: Date) {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + 1);
  while (!isBusinessDay(d)) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

function addBusinessDays(date: Date, days: number) {
  const d = new Date(date);
  let remaining = days;
  while (remaining > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (isBusinessDay(d)) remaining--;
  }
  return d;
}

function accountingDateForReservation(platform: Platform, checkIn: string, checkOut: string) {
  const inDate = new Date(`${checkIn}T00:00:00Z`);
  const outDate = new Date(`${checkOut}T00:00:00Z`);
  if (platform === "booking") return nextBusinessDay(addBusinessDays(outDate, 2));
  return nextBusinessDay(inDate);
}

function cleanupPreviewStore() {
  const now = Date.now();
  for (const [token, entry] of previewStore.entries()) {
    if (now - entry.createdAt > PREVIEW_TTL_MS) {
      previewStore.delete(token);
    }
  }
}

async function autoCreateCleaning(reservationId: number, checkOut: string, nights: number, cleaningCost?: number) {
  const today = new Date().toISOString().split("T")[0];
  if (checkOut > today) return;

  const existing = await db.select({ id: cleaningsTable.id })
    .from(cleaningsTable)
    .where(eq(cleaningsTable.reservationId, reservationId));
  if (existing.length > 0) return;

  const cost = (cleaningCost != null && cleaningCost > 0)
    ? cleaningCost
    : (nights < LONG_STAY_THRESHOLD ? CLEANING_COST_SHORT : CLEANING_COST_LONG);

  const dateObj = new Date(checkOut);
  const year = dateObj.getFullYear();
  const month = dateObj.getMonth() + 1;

  await db.insert(cleaningsTable).values({
    date: checkOut,
    cost: cost.toString(),
    cleanerName: DEFAULT_CLEANER_NAME,
    reservationId,
    year,
    month,
    paid: false,
  });
}

function parseWorkbookToPayload(workbook: XLSX.WorkBook, uploadedFileName: string): ParsedImportPayload {
  const payload: ParsedImportPayload = {
    reservations: [],
    withdrawals: [],
    reservationsSkipped: 0,
    withdrawalsSkipped: 0,
    errors: [],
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

    const headerRow = rows[0].map((h) => normalizeHeader(h));
    const defaultPlatform = detectDefaultPlatform(sheetName, uploadedFileName, headerRow);

    const colIdx = {
      platform: findHeaderIndex(headerRow, ["plataforma", "platform", "canal", "source"]),
      guest: findHeaderIndex(headerRow, ["nombre", "nombre de la persona", "huesped", "hu", "guest"]),
      checkIn: findHeaderIndex(headerRow, ["entrada", "check-in", "check in", "checkin", "start date", "fecha de inicio"]),
      checkOut: findHeaderIndex(headerRow, ["salida", "check-out", "check out", "checkout", "end date", "fecha de finalizacion"]),
      nights: findHeaderIndex(headerRow, ["noches", "nights"]),
      adults: findHeaderIndex(headerRow, ["adultos", "adults"]),
      children: findHeaderIndex(headerRow, ["ninos", "niños", "children", "child"]),
      babies: findHeaderIndex(headerRow, ["bebes", "bebés", "babies", "infants", "infant"]),
      price: findHeaderIndex(headerRow, ["precio", "importe total", "total", "gross", "amount", "ingresos", "importe"]),
      net: findHeaderIndex(headerRow, ["neto", "payout", "earnings", "cobro", "ganancia", "ingresos"]),
      cleaning: findHeaderIndex(headerRow, ["limpieza", "cleaning"]),
    };

    if (colIdx.guest === -1 || colIdx.checkIn === -1 || colIdx.checkOut === -1) {
      payload.errors.push(`Hoja ${sheetName}: faltan columnas mínimas (huésped, entrada o salida)`);
      continue;
    }

    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      if (!row) continue;

      const platformRaw = colIdx.platform >= 0 ? String(row[colIdx.platform] ?? "") : "";
      const platform = normalizePlatform(platformRaw) ?? defaultPlatform;
      if (!platform) {
        payload.reservationsSkipped++;
        continue;
      }

      const guestName = normalizeImportedText(row[colIdx.guest]);
      if (!guestName) {
        payload.reservationsSkipped++;
        continue;
      }

      const parsedNights = colIdx.nights >= 0 ? parseAmountValue(row[colIdx.nights]) : null;
      const reservationDates = parseReservationDatesWithNights(
        row[colIdx.checkIn],
        row[colIdx.checkOut],
        parsedNights,
        platform
      );
      const importedNights = parsedNights != null && parsedNights > 0 ? Math.round(parsedNights) : null;
      const rowDateFallback =
        !reservationDates && importedNights != null
          ? findRowDatePairMatchingNights(row, importedNights)
          : null;

      if (!reservationDates && !rowDateFallback) {
        payload.errors.push(
          `Fila ${i + 1} (${sheetName}): las fechas no coinciden con las ${importedNights ?? "?"} noches del archivo`
        );
        payload.reservationsSkipped++;
        continue;
      }

      const checkIn = reservationDates?.checkIn ?? rowDateFallback!.checkIn;
      const checkOut = reservationDates?.checkOut ?? rowDateFallback!.checkOut;
      const nights = reservationDates?.nights ?? importedNights!;
      const dateWarning = reservationDates?.warning ?? rowDateFallback?.warning;
      if (dateWarning) {
        payload.errors.push(`Fila ${i + 1} (${sheetName}): ${dateWarning}`);
      }
      const guestsCount = colIdx.adults >= 0 ? parseWholeCount(row[colIdx.adults], 1) : 1;
      const childrenCount = colIdx.children >= 0 ? parseWholeCount(row[colIdx.children], 0) : 0;
      const babiesCount = colIdx.babies >= 0 ? parseWholeCount(row[colIdx.babies], 0) : 0;
      const parsedGross = colIdx.price >= 0 ? parseAmountValue(row[colIdx.price]) : null;
      const grossAmount = parsedGross ?? 0;
      if (grossAmount <= 0) {
        payload.errors.push(`Fila ${i + 1} (${sheetName}): importe bruto inválido`);
        payload.reservationsSkipped++;
        continue;
      }
      const effectivePlatform: Platform = (platform === "private" && grossAmount === 0) ? "own" : platform;

      const platformFee = (effectivePlatform === "booking" || effectivePlatform === "airbnb")
        ? Number((grossAmount * IMPORT_VAT_RATE).toFixed(2))
        : 0;
      const netAmount = Number((grossAmount - platformFee).toFixed(2));
      const rawCleaning = colIdx.cleaning >= 0 ? parseAmountValue(row[colIdx.cleaning]) : null;
      const cleaningCost = rawCleaning && rawCleaning > 0 ? rawCleaning : (nights < LONG_STAY_THRESHOLD ? CLEANING_COST_SHORT : CLEANING_COST_LONG);
      const accountingDate = accountingDateForReservation(effectivePlatform, checkIn, checkOut);
      const year = accountingDate.getUTCFullYear();
      const month = accountingDate.getUTCMonth() + 1;

      payload.reservations.push({
        platform: effectivePlatform,
        guestName,
        checkIn,
        checkOut,
        nights,
        guestsCount,
        childrenCount,
        babiesCount,
        grossAmount,
        platformFee,
        netAmount,
        cleaningCost,
        year,
        month,
        source: `${sheetName} · fila ${i + 1}`,
      });
    }
  }

  for (const sheetName of withdrawalSheets) {
    const yearMatch = sheetName.match(/(\d{4})/);
    if (!yearMatch) continue;
    const year = parseInt(yearMatch[1], 10);

    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null }) as (string | number | null)[][];

    if (rows.length < 2) continue;
    const header = rows[0].map((h) => normalizeHeader(h));
    const dateCol = header.findIndex((h) => h.includes("fecha") || h.includes("date"));
    const amountCol = header.findIndex((h) => h.includes("retirado") || h.includes("importe") || h.includes("cantidad") || h.includes("amount"));

    if (dateCol === -1 || amountCol === -1) continue;

    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      const rawDate = row[dateCol];
      const rawAmount = row[amountCol];

      if (rawDate === null || rawAmount === null) continue;

      const date = parseDateValue(rawDate, "dmy");
      const amount = parseAmountValue(rawAmount);
      if (!date || amount == null || amount <= 0) {
        payload.withdrawalsSkipped++;
        continue;
      }

      const dateObj = new Date(date);
      const month = dateObj.getUTCMonth() + 1;

      payload.withdrawals.push({
        date,
        amount,
        year,
        month,
        source: `${sheetName} · fila ${i + 1}`,
      });
    }
  }

  return payload;
}

async function confirmPayloadImport(payload: ParsedImportPayload) {
  const results = {
    reservationsImported: 0,
    reservationsSkipped: payload.reservationsSkipped,
    withdrawalsImported: 0,
    withdrawalsSkipped: payload.withdrawalsSkipped,
    errors: [...payload.errors] as string[],
  };

  for (const reservation of payload.reservations) {
    try {
      const existing = await db.select({ id: reservationsTable.id })
        .from(reservationsTable)
        .where(
          and(
            eq(reservationsTable.guestName, reservation.guestName),
            eq(reservationsTable.checkIn, reservation.checkIn),
            eq(reservationsTable.checkOut, reservation.checkOut),
            eq(reservationsTable.platform, reservation.platform)
          )
        );
      const existingOwn = reservation.platform === "own"
        ? await db.select({ id: reservationsTable.id })
          .from(reservationsTable)
          .where(
            and(
              eq(reservationsTable.platform, "own"),
              eq(reservationsTable.checkIn, reservation.checkIn),
              eq(reservationsTable.checkOut, reservation.checkOut)
            )
          )
        : [];

      if (existing.length > 0 || existingOwn.length > 0) {
        results.reservationsSkipped++;
        continue;
      }

      const [inserted] = await db.insert(reservationsTable).values({
        platform: reservation.platform,
        guestName: reservation.guestName,
        checkIn: reservation.checkIn,
        checkOut: reservation.checkOut,
        nights: reservation.nights,
        grossAmount: reservation.grossAmount.toString(),
        platformFee: reservation.platformFee.toString(),
        netAmount: reservation.netAmount.toString(),
        cleaningCost: reservation.cleaningCost.toString(),
        guestsCount: reservation.guestsCount,
        childrenCount: reservation.childrenCount,
        babiesCount: reservation.babiesCount,
        needsCrib: false,
        needsHighChair: false,
        needsBabyBath: false,
        year: reservation.year,
        month: reservation.month,
      }).returning();

      await autoCreateCleaning(inserted.id, inserted.checkOut, inserted.nights, reservation.cleaningCost);
      results.reservationsImported++;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      results.errors.push(`${reservation.source}: ${msg}`);
      results.reservationsSkipped++;
    }
  }

  for (const withdrawal of payload.withdrawals) {
    try {
      const existing = await db.select({ id: withdrawalsTable.id })
        .from(withdrawalsTable)
        .where(and(
          eq(withdrawalsTable.date, withdrawal.date),
          eq(withdrawalsTable.year, withdrawal.year)
        ));

      if (existing.length > 0) {
        results.withdrawalsSkipped++;
        continue;
      }

      await db.insert(withdrawalsTable).values({
        date: withdrawal.date,
        amount: withdrawal.amount.toString(),
        cleanerName: DEFAULT_CLEANER_NAME,
        year: withdrawal.year,
        month: withdrawal.month,
      });
      results.withdrawalsImported++;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      results.errors.push(`${withdrawal.source}: ${msg}`);
      results.withdrawalsSkipped++;
    }
  }

  const parts = [];
  if (results.reservationsImported > 0 || results.reservationsSkipped > 0)
    parts.push(`${results.reservationsImported} reservas importadas, ${results.reservationsSkipped} omitidas`);
  if (results.withdrawalsImported > 0 || results.withdrawalsSkipped > 0)
    parts.push(`${results.withdrawalsImported} retiradas importadas, ${results.withdrawalsSkipped} omitidas`);

  return {
    success: true,
    message: `Importación completada: ${parts.join(" · ") || "sin cambios"}.`,
    ...results,
  };
}

router.post("/import/preview", upload.single("file"), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: "No file uploaded" });
    return;
  }

  cleanupPreviewStore();
  const workbook = XLSX.read(req.file.buffer, { type: "buffer" });
  const payload = parseWorkbookToPayload(workbook, req.file.originalname ?? "");

  const token = randomUUID();
  previewStore.set(token, {
    createdAt: Date.now(),
    payload,
  });

  res.json({
    success: true,
    token,
    message: `Se han procesado ${payload.reservations.length} reservas para revisión antes de importar.`,
    reservationsToImport: payload.reservations.length,
    withdrawalsToImport: payload.withdrawals.length,
    reservationsSkipped: payload.reservationsSkipped,
    withdrawalsSkipped: payload.withdrawalsSkipped,
    errors: payload.errors,
    reservations: payload.reservations,
  });
});

router.post("/import/confirm", async (req, res) => {
  cleanupPreviewStore();
  const token = String(req.body?.token ?? "");
  if (!token) {
    res.status(400).json({ error: "Token de importación no proporcionado" });
    return;
  }

  const entry = previewStore.get(token);
  if (!entry) {
    res.status(404).json({ error: "Previsualización expirada o inexistente. Vuelve a cargar el archivo." });
    return;
  }

  previewStore.delete(token);
  const result = await confirmPayloadImport(entry.payload);
  res.json(result);
});

router.post("/import/excel", upload.single("file"), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: "No file uploaded" });
    return;
  }

  const workbook = XLSX.read(req.file.buffer, { type: "buffer" });
  const payload = parseWorkbookToPayload(workbook, req.file.originalname ?? "");
  const result = await confirmPayloadImport(payload);
  res.json(result);
});

export default router;
