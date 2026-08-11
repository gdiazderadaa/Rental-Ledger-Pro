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

type Platform = "booking" | "airbnb" | "private" | "own";

interface ParsedReservation {
  platform: Platform;
  guestName: string;
  checkIn: string;
  checkOut: string;
  nights: number;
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

function normalizeHeader(value: unknown): string {
  let s = String(value ?? "").trim();
  // Airbnb CSVs may arrive with UTF-8 text interpreted as latin1 (mojibake).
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
    .toLowerCase()
    .trim();
}

function findHeaderIndex(headerRow: string[], keywords: string[]): number {
  return headerRow.findIndex((h) => keywords.some((keyword) => h.includes(keyword)));
}

function parseDateValue(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return excelDateToISO(value);
  }

  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;

  const slashMatch = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slashMatch) {
    const day = Number(slashMatch[1]);
    const month = Number(slashMatch[2]);
    const year = Number(slashMatch[3]);
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  const dashMatch = raw.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (dashMatch) {
    const day = Number(dashMatch[1]);
    const month = Number(dashMatch[2]);
    const year = Number(dashMatch[3]);
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function parseAmountValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;

  const raw = value.trim();
  if (!raw) return null;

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

function nightsBetween(checkInISO: string, checkOutISO: string): number {
  const checkIn = new Date(`${checkInISO}T00:00:00Z`);
  const checkOut = new Date(`${checkOutISO}T00:00:00Z`);
  const diff = Math.round((checkOut.getTime() - checkIn.getTime()) / (1000 * 60 * 60 * 24));
  return Math.max(1, diff);
}

function detectDefaultPlatform(sheetName: string, fileName: string, headerRow: string[]): "airbnb" | null {
  const source = `${sheetName} ${fileName}`.toLowerCase();
  if (source.includes("airbnb")) return "airbnb";
  const looksLikeAirbnb =
    headerRow.some((h) => h.includes("confirmation code") || h.includes("codigo de confirmacion")) ||
    (headerRow.some((h) => h.includes("guest") || h.includes("huesped")) &&
      headerRow.some((h) => h.includes("check-in") || h.includes("check in") || h.includes("entrada") || h.includes("fecha de inicio")) &&
      headerRow.some((h) => h.includes("checkout") || h.includes("check out") || h.includes("salida") || h.includes("fecha de finalizacion")));
  return looksLikeAirbnb ? "airbnb" : null;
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
  // Airbnb CSVs may arrive with UTF-8 text interpreted as latin1 (mojibake).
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
    .toLowerCase()
    .trim();
}

function findHeaderIndex(headerRow: string[], keywords: string[]): number {
  return headerRow.findIndex((h) => keywords.some((keyword) => h.includes(keyword)));
}

function parseDateValue(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return excelDateToISO(value);
  }

  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;

  const slashMatch = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slashMatch) {
    const day = Number(slashMatch[1]);
    const month = Number(slashMatch[2]);
    const year = Number(slashMatch[3]);
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  const dashMatch = raw.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (dashMatch) {
    const day = Number(dashMatch[1]);
    const month = Number(dashMatch[2]);
    const year = Number(dashMatch[3]);
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function parseAmountValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;

  const raw = value.trim();
  if (!raw) return null;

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

function nightsBetween(checkInISO: string, checkOutISO: string): number {
  const checkIn = new Date(`${checkInISO}T00:00:00Z`);
  const checkOut = new Date(`${checkOutISO}T00:00:00Z`);
  const diff = Math.round((checkOut.getTime() - checkIn.getTime()) / (1000 * 60 * 60 * 24));
  return Math.max(1, diff);
}

function detectDefaultPlatform(sheetName: string, fileName: string, headerRow: string[]): "airbnb" | null {
  const source = `${sheetName} ${fileName}`.toLowerCase();
  if (source.includes("airbnb")) return "airbnb";
  const looksLikeAirbnb =
    headerRow.some((h) => h.includes("confirmation code") || h.includes("codigo de confirmacion")) ||
    (headerRow.some((h) => h.includes("guest") || h.includes("huesped")) &&
      headerRow.some((h) => h.includes("check-in") || h.includes("check in") || h.includes("entrada") || h.includes("fecha de inicio")) &&
      headerRow.some((h) => h.includes("checkout") || h.includes("check out") || h.includes("salida") || h.includes("fecha de finalizacion")));
  return looksLikeAirbnb ? "airbnb" : null;
}

function cleanupPreviewStore() {
  const now = Date.now();
  for (const [token, entry] of previewStore.entries()) {
    if (now - entry.createdAt > PREVIEW_TTL_MS) {
      previewStore.delete(token);
    }
  }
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

function accountingDateForReservation(platform: "booking" | "airbnb" | "private" | "own", checkIn: string, checkOut: string) {
  const inDate = new Date(`${checkIn}T00:00:00Z`);
  const outDate = new Date(`${checkOut}T00:00:00Z`);
  if (platform === "booking") return nextBusinessDay(addBusinessDays(outDate, 2));
  return nextBusinessDay(inDate);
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

router.post("/import/excel", upload.single("file"), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: "No file uploaded" });
    return;
  }

  const workbook = XLSX.read(req.file.buffer, { type: "buffer" });
  const uploadedFileName = req.file.originalname ?? "";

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

    const headerRow = rows[0].map((h) => normalizeHeader(h));
    const defaultPlatform = detectDefaultPlatform(sheetName, uploadedFileName, headerRow);

    const colIdx = {
      platform: findHeaderIndex(headerRow, ["plataforma", "platform", "canal", "source"]),
      guest: findHeaderIndex(headerRow, ["nombre", "huesped", "hu", "guest"]),
      checkIn: findHeaderIndex(headerRow, ["entrada", "check-in", "check in", "checkin", "start date", "fecha de inicio"]),
      checkOut: findHeaderIndex(headerRow, ["salida", "check-out", "check out", "checkout", "end date", "fecha de finalizacion"]),
      nights: findHeaderIndex(headerRow, ["noches", "nights"]),
      price: findHeaderIndex(headerRow, ["precio", "importe total", "total", "gross", "amount", "reservada"]),
      fee: findHeaderIndex(headerRow, ["iva", "comision", "comision airbnb", "service fee", "host fee"]),
      net: findHeaderIndex(headerRow, ["neto", "payout", "earnings", "cobro", "ganancia", "ingresos"]),
      cleaning: findHeaderIndex(headerRow, ["limpieza", "cleaning"]),
    };

    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      if (!row) continue;

      const platformRaw = colIdx.platform >= 0 ? String(row[colIdx.platform] ?? "") : "";
      const platform = normalizePlatform(platformRaw) ?? defaultPlatform;
      if (!platform) {
        results.reservationsSkipped++;
        continue;
      }

      if (colIdx.guest === -1 || colIdx.checkIn === -1 || colIdx.checkOut === -1) {
        results.errors.push(`Hoja ${sheetName}: faltan columnas mínimas (huésped, entrada o salida)`);
        break;
      }

      const guestName = String(row[colIdx.guest] ?? "").trim();
      if (!guestName) {
        results.reservationsSkipped++;
        continue;
      }

      const checkIn = parseDateValue(row[colIdx.checkIn]);
      const checkOut = parseDateValue(row[colIdx.checkOut]);
      if (!checkIn || !checkOut) {
        results.errors.push(`Fila ${i + 1} (${sheetName}): fechas inválidas`);
        results.reservationsSkipped++;
        continue;
      }

      const parsedNights = colIdx.nights >= 0 ? parseAmountValue(row[colIdx.nights]) : null;
      const nights = parsedNights && parsedNights > 0 ? Math.round(parsedNights) : nightsBetween(checkIn, checkOut);
      const parsedGross = colIdx.price >= 0 ? parseAmountValue(row[colIdx.price]) : null;
      const parsedNet = colIdx.net >= 0 ? parseAmountValue(row[colIdx.net]) : null;
      const parsedFee = colIdx.fee >= 0 ? parseAmountValue(row[colIdx.fee]) : null;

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
          guest: findHeaderIndex(headerRow, ["nombre", "huesped", "hu", "guest"]),
          checkIn: findHeaderIndex(headerRow, ["entrada", "check-in", "check in", "checkin", "start date", "fecha de inicio"]),
          checkOut: findHeaderIndex(headerRow, ["salida", "check-out", "check out", "checkout", "end date", "fecha de finalizacion"]),
          nights: findHeaderIndex(headerRow, ["noches", "nights"]),
          price: findHeaderIndex(headerRow, ["precio", "importe total", "total", "gross", "amount", "reservada"]),
          fee: findHeaderIndex(headerRow, ["iva", "comision", "comision airbnb", "service fee", "host fee"]),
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

          const guestName = String(row[colIdx.guest] ?? "").trim();
          if (!guestName) {
            payload.reservationsSkipped++;
            continue;
          }

          const checkIn = parseDateValue(row[colIdx.checkIn]);
          const checkOut = parseDateValue(row[colIdx.checkOut]);
          if (!checkIn || !checkOut) {
            payload.errors.push(`Fila ${i + 1} (${sheetName}): fechas inválidas`);
            payload.reservationsSkipped++;
            continue;
          }

          const parsedNights = colIdx.nights >= 0 ? parseAmountValue(row[colIdx.nights]) : null;
          const nights = parsedNights && parsedNights > 0 ? Math.round(parsedNights) : nightsBetween(checkIn, checkOut);
          const parsedGross = colIdx.price >= 0 ? parseAmountValue(row[colIdx.price]) : null;
          const parsedNet = colIdx.net >= 0 ? parseAmountValue(row[colIdx.net]) : null;
          const parsedFee = colIdx.fee >= 0 ? parseAmountValue(row[colIdx.fee]) : null;
          const grossAmount = parsedGross ?? parsedNet ?? 0;
          const effectivePlatform: Platform = (platform === "private" && grossAmount === 0) ? "own" : platform;

          let platformFee = parsedFee ?? 0;
          if (parsedGross != null && parsedNet != null) {
            platformFee = Math.max(0, parsedGross - parsedNet);
          }
          if (effectivePlatform === "private") {
            platformFee = 0;
          }

          const netAmount = parsedNet ?? (grossAmount - platformFee);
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

          const date = parseDateValue(rawDate);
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
            guestsCount: 1,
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
      const grossAmount = parsedGross ?? parsedNet ?? 0;
    router.post("/import/preview", upload.single("file"), async (req, res) => {
      let platformFee = parsedFee ?? 0;
      if (parsedGross != null && parsedNet != null) {
        platformFee = Math.max(0, parsedGross - parsedNet);
      }
      if (effectivePlatform === "private") {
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
