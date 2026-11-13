import { Router, type IRouter } from "express";
import multer from "multer";
import XLSX from "xlsx";
import { randomUUID } from "node:crypto";
import { db } from "@workspace/db";
import { reservationsTable, cleaningsTable, withdrawalsTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { getCleaningCostFromDB } from "../lib/pricing";
import { getApplicableTaxRate } from "../lib/tax";

const router: IRouter = Router();
const upload = multer({ storage: multer.memoryStorage() });

const DEFAULT_CLEANER_NAME = "Nevi";
const PREVIEW_TTL_MS = 15 * 60 * 1000;

type Platform = "booking" | "airbnb" | "vrbo" | "private" | "own";

type ImportField =
  | "platform"
  | "guest"
  | "bookingDate"
  | "checkIn"
  | "checkOut"
  | "nights"
  | "adults"
  | "children"
  | "babies"
  | "price"
  | "cleaning";

type ImportColumnMapping = Partial<Record<ImportField, string>>;

interface ImportColumnOption {
  key: string;
  label: string;
}

interface ParsedReservation {
  platform: Platform;
  guestName: string;
  bookingDate: string;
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
  fileBuffer: Buffer;
  fileName: string;
  columns: ImportColumnOption[];
  mapping: ImportColumnMapping;
  platformDefault: Platform | null;
}

const previewStore = new Map<string, PreviewEntry>();

const IMPORT_FIELD_KEYWORDS: Record<ImportField, string[]> = {
  platform: ["plataforma", "platform", "canal", "source"],
  guest: ["nombre", "nombre de la persona", "huesped", "hu", "guest"],
  bookingDate: ["fecha de reserva", "fecha de contratacion", "booking date", "reservation date", "date booked"],
  checkIn: ["entrada", "check-in", "check in", "checkin", "start date", "fecha de inicio", "arrival"],
  checkOut: ["salida", "check-out", "check out", "checkout", "end date", "fecha de finalizacion", "departure"],
  nights: ["noches", "nights"],
  adults: ["adultos", "adults"],
  children: ["ninos", "niños", "children", "child"],
  babies: ["bebes", "bebés", "babies", "infants", "infant"],
  price: ["precio", "importe total", "total", "gross", "amount", "ingresos", "importe", "final amount", "original amount"],
  cleaning: ["limpieza", "cleaning"],
};

function findHeaderKeyByCandidates(headerRow: string[], candidates: string[]): string | undefined {
  const normalizedCandidates = candidates.map((candidate) => normalizeHeader(candidate)).filter(Boolean);
  for (const candidate of normalizedCandidates) {
    const exact = headerRow.find((h) => h === candidate);
    if (exact) return exact;
  }
  for (const candidate of normalizedCandidates) {
    const contains = headerRow.find((h) => h.includes(candidate));
    if (contains) return contains;
  }
  return undefined;
}

function getPlatformDefaultMapping(headerRow: string[], platform: Platform | null): ImportColumnMapping {
  if (platform !== "booking") return {};
  const mapping: ImportColumnMapping = {};

  mapping.guest = findHeaderKeyByCandidates(headerRow, ["Guest name", "Booker name"]);
  mapping.checkIn = findHeaderKeyByCandidates(headerRow, ["Arrival"]);
  mapping.checkOut = findHeaderKeyByCandidates(headerRow, ["Departure"]);
  mapping.nights = findHeaderKeyByCandidates(headerRow, ["Room nights"]);
  mapping.adults = findHeaderKeyByCandidates(headerRow, ["Persons"]);
  mapping.price = findHeaderKeyByCandidates(headerRow, ["Final amount", "Original amount"]);

  return mapping;
}

function buildColumnOptions(headerRaw: unknown[], headerNormalized: string[]): ImportColumnOption[] {
  const options: ImportColumnOption[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < headerNormalized.length; i++) {
    const key = headerNormalized[i];
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const label = normalizeImportedText(headerRaw[i] ?? key) || key;
    options.push({ key, label });
  }

  return options;
}

function resolveColumnIndex(
  field: ImportField,
  headerRow: string[],
  mapping?: ImportColumnMapping
): { index: number; mappedKey: string | null } {
  const mappedKey = mapping?.[field]?.trim() ?? "";
  if (mappedKey) {
    const mappedIdx = headerRow.findIndex((h) => h === mappedKey);
    if (mappedIdx >= 0) {
      return { index: mappedIdx, mappedKey };
    }
  }

  const index = findHeaderIndex(headerRow, IMPORT_FIELD_KEYWORDS[field]);
  const autoKey = index >= 0 ? headerRow[index] : null;
  return { index, mappedKey: autoKey };
}

function excelDateToISO(serial: number): string {
  const utcDays = serial - 25569;
  const utcMs = utcDays * 86400 * 1000;
  const date = new Date(utcMs);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function normalizePlatform(raw: string): "booking" | "airbnb" | "vrbo" | "private" | null {
  const s = (raw || "").toLowerCase().trim();
  if (s === "booking" || s.includes("booking")) return "booking";
  if (s === "airbnb" || s.includes("airbnb")) return "airbnb";
  if (s === "vrbo" || s.includes("vrbo")) return "vrbo";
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

  return {
    checkIn: checkInDmy,
    checkOut: checkOutDmy,
    nights: importedNights,
    warning: `las fechas no coinciden con ${importedNights} noches del archivo`,
  };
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

function detectDefaultPlatform(sheetName: string, fileName: string, headerRow: string[]): Platform | null {
  const source = `${sheetName} ${fileName}`.toLowerCase();
  if (source.includes("airbnb")) return "airbnb";
  if (source.includes("booking")) return "booking";
  if (source.includes("vrbo")) return "vrbo";

  const hasConfirmationCode = headerRow.some((h) => h.includes("confirmation code") || h.includes("codigo de confirmacion"));
  const hasCheckIn = headerRow.some((h) => h.includes("check in") || h.includes("entrada") || h.includes("fecha de inicio") || h.includes("arrival"));
  const hasCheckOut = headerRow.some((h) => h.includes("check out") || h.includes("salida") || h.includes("fecha de finalizacion") || h.includes("departure"));
  if (hasConfirmationCode && hasCheckIn && hasCheckOut) return "airbnb";

  const looksLikeAirbnb =
    hasConfirmationCode ||
    (headerRow.some((h) => h.includes("guest") || h.includes("huesped") || h.includes("nombre de la persona")) && hasCheckIn && hasCheckOut);
  if (looksLikeAirbnb) return "airbnb";

  const hasBookingReservationNumber = headerRow.some((h) => h.includes("reservation number"));
  const hasBookingFinalAmount = headerRow.some((h) => h.includes("final amount"));
  const hasBookingBooker = headerRow.some((h) => h.includes("booker name"));
  const hasBookingGuest = headerRow.some((h) => h.includes("guest name"));
  const hasBookingRoomNights = headerRow.some((h) => h.includes("room nights") || h.includes("nights"));

  if (hasCheckIn && hasCheckOut && hasBookingReservationNumber && hasBookingFinalAmount && hasBookingRoomNights && (hasBookingBooker || hasBookingGuest)) {
    return "booking";
  }

  return null;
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
    : await getCleaningCostFromDB(nights, checkOut);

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

async function parseWorkbookToPayload(
  workbook: XLSX.WorkBook,
  uploadedFileName: string,
  mapping?: ImportColumnMapping,
  platformDefault?: Platform | null
): Promise<{ payload: ParsedImportPayload; columns: ImportColumnOption[]; mapping: ImportColumnMapping; detectedPlatform: Platform | null }> {
  const payload: ParsedImportPayload = {
    reservations: [],
    withdrawals: [],
    reservationsSkipped: 0,
    withdrawalsSkipped: 0,
    errors: [],
  };
  const resolvedMapping: ImportColumnMapping = {};
  let columns: ImportColumnOption[] = [];
  let detectedPlatform: Platform | null = platformDefault ?? null;
  const cleaningCostCache = new Map<string, number>();

  const resolveCleaningCost = async (nights: number, reservationDate: string) => {
    const cacheKey = `${nights}|${reservationDate}`;
    const cached = cleaningCostCache.get(cacheKey);
    if (cached != null) return cached;
    const computed = await getCleaningCostFromDB(nights, reservationDate);
    cleaningCostCache.set(cacheKey, computed);
    return computed;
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

    const headerRaw = rows[0];
    const headerRow = rows[0].map((h) => normalizeHeader(h));
    if (columns.length === 0) {
      columns = buildColumnOptions(headerRaw, headerRow);
    }
    const defaultPlatform = detectDefaultPlatform(sheetName, uploadedFileName, headerRow);
    if (!detectedPlatform && defaultPlatform) detectedPlatform = defaultPlatform;
    const mappingWithDefaults: ImportColumnMapping = {
      ...getPlatformDefaultMapping(headerRow, platformDefault ?? defaultPlatform),
      ...(mapping ?? {}),
    };

    const platformCol = resolveColumnIndex("platform", headerRow, mappingWithDefaults);
    const guestCol = resolveColumnIndex("guest", headerRow, mappingWithDefaults);
    const bookingDateCol = resolveColumnIndex("bookingDate", headerRow, mappingWithDefaults);
    const checkInCol = resolveColumnIndex("checkIn", headerRow, mappingWithDefaults);
    const checkOutCol = resolveColumnIndex("checkOut", headerRow, mappingWithDefaults);
    const nightsCol = resolveColumnIndex("nights", headerRow, mappingWithDefaults);
    const adultsCol = resolveColumnIndex("adults", headerRow, mappingWithDefaults);
    const childrenCol = resolveColumnIndex("children", headerRow, mappingWithDefaults);
    const babiesCol = resolveColumnIndex("babies", headerRow, mappingWithDefaults);
    const priceCol = resolveColumnIndex("price", headerRow, mappingWithDefaults);
    const cleaningCol = resolveColumnIndex("cleaning", headerRow, mappingWithDefaults);

    if (platformCol.mappedKey && !resolvedMapping.platform) resolvedMapping.platform = platformCol.mappedKey;
    if (guestCol.mappedKey && !resolvedMapping.guest) resolvedMapping.guest = guestCol.mappedKey;
    if (bookingDateCol.mappedKey && !resolvedMapping.bookingDate) resolvedMapping.bookingDate = bookingDateCol.mappedKey;
    if (checkInCol.mappedKey && !resolvedMapping.checkIn) resolvedMapping.checkIn = checkInCol.mappedKey;
    if (checkOutCol.mappedKey && !resolvedMapping.checkOut) resolvedMapping.checkOut = checkOutCol.mappedKey;
    if (nightsCol.mappedKey && !resolvedMapping.nights) resolvedMapping.nights = nightsCol.mappedKey;
    if (adultsCol.mappedKey && !resolvedMapping.adults) resolvedMapping.adults = adultsCol.mappedKey;
    if (childrenCol.mappedKey && !resolvedMapping.children) resolvedMapping.children = childrenCol.mappedKey;
    if (babiesCol.mappedKey && !resolvedMapping.babies) resolvedMapping.babies = babiesCol.mappedKey;
    if (priceCol.mappedKey && !resolvedMapping.price) resolvedMapping.price = priceCol.mappedKey;
    if (cleaningCol.mappedKey && !resolvedMapping.cleaning) resolvedMapping.cleaning = cleaningCol.mappedKey;

    const colIdx = {
      platform: platformCol.index,
      guest: guestCol.index,
      bookingDate: bookingDateCol.index,
      checkIn: checkInCol.index,
      checkOut: checkOutCol.index,
      nights: nightsCol.index,
      adults: adultsCol.index,
      children: childrenCol.index,
      babies: babiesCol.index,
      price: priceCol.index,
      cleaning: cleaningCol.index,
    };

    if (colIdx.guest === -1 || colIdx.checkIn === -1 || colIdx.checkOut === -1) {
      payload.errors.push(`Hoja ${sheetName}: faltan columnas mínimas (huésped, entrada o salida)`);
      continue;
    }

    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      if (!row) continue;

      const platformRaw = colIdx.platform >= 0 ? String(row[colIdx.platform] ?? "") : "";
      const platform = platformDefault ?? normalizePlatform(platformRaw) ?? defaultPlatform;
      if (!platform) {
        payload.reservationsSkipped++;
        continue;
      }

      const guestName = normalizeImportedText(row[colIdx.guest]);
      if (!guestName) {
        payload.reservationsSkipped++;
        continue;
      }

      const rawBookingDate = colIdx.bookingDate >= 0 ? row[colIdx.bookingDate] : null;
      const bookingDate = rawBookingDate == null || String(rawBookingDate).trim() === ""
        ? new Date().toISOString().slice(0, 10)
        : parseDateValue(rawBookingDate, "dmy");
      if (!bookingDate) {
        payload.errors.push(`Fila ${i + 1} (${sheetName}): fecha de reserva inválida`);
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
      if (!reservationDates) {
        payload.errors.push(`Fila ${i + 1} (${sheetName}): fechas inválidas en columnas de entrada/salida`);
        payload.reservationsSkipped++;
        continue;
      }

      const checkIn = reservationDates.checkIn;
      const checkOut = reservationDates.checkOut;
      const nights = reservationDates.nights;
      const dateWarning = reservationDates.warning;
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

      const taxRate = await getApplicableTaxRate(checkIn);
      const platformFee = (effectivePlatform === "booking" || effectivePlatform === "airbnb" || effectivePlatform === "vrbo")
        ? Number((grossAmount * taxRate).toFixed(2))
        : 0;
      const netAmount = Number((grossAmount - platformFee).toFixed(2));
      const rawCleaning = colIdx.cleaning >= 0 ? parseAmountValue(row[colIdx.cleaning]) : null;
      const cleaningCost = rawCleaning && rawCleaning > 0
        ? rawCleaning
        : await resolveCleaningCost(nights, checkIn);
      const accountingDate = accountingDateForReservation(effectivePlatform, checkIn, checkOut);
      const year = accountingDate.getUTCFullYear();
      const month = accountingDate.getUTCMonth() + 1;

      payload.reservations.push({
        platform: effectivePlatform,
        guestName,
        bookingDate,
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

  return { payload, columns, mapping: resolvedMapping, detectedPlatform };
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
        bookingDate: reservation.bookingDate,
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
  const parsed = await parseWorkbookToPayload(workbook, req.file.originalname ?? "");
  const payload = parsed.payload;
  const defaultPlatform = parsed.detectedPlatform ?? payload.reservations[0]?.platform ?? null;

  const token = randomUUID();
  previewStore.set(token, {
    createdAt: Date.now(),
    payload,
    fileBuffer: Buffer.from(req.file.buffer),
    fileName: req.file.originalname ?? "",
    columns: parsed.columns,
    mapping: parsed.mapping,
    platformDefault: defaultPlatform,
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
    columns: parsed.columns,
    mapping: parsed.mapping,
    platformDefault: defaultPlatform,
  });
});

router.post("/import/preview/remap", async (req, res) => {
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

  const rawMapping = req.body?.mapping;
  const mapping: ImportColumnMapping = {};
  if (rawMapping && typeof rawMapping === "object") {
    for (const [key, value] of Object.entries(rawMapping)) {
      if (typeof value !== "string") continue;
      const normalizedKey = normalizeHeader(value);
      if (!normalizedKey) continue;
      if (
        key === "platform" ||
        key === "guest" ||
        key === "bookingDate" ||
        key === "checkIn" ||
        key === "checkOut" ||
        key === "nights" ||
        key === "adults" ||
        key === "children" ||
        key === "babies" ||
        key === "price" ||
        key === "cleaning"
      ) {
        mapping[key] = normalizedKey;
      }
    }
  }

  const rawPlatformDefault = req.body?.platformDefault;
  let platformDefault: Platform | null = entry.platformDefault;
  if (rawPlatformDefault === "booking" || rawPlatformDefault === "airbnb" || rawPlatformDefault === "vrbo" || rawPlatformDefault === "private" || rawPlatformDefault === "own") {
    platformDefault = rawPlatformDefault;
  }

  const workbook = XLSX.read(entry.fileBuffer, { type: "buffer" });
  const parsed = await parseWorkbookToPayload(workbook, entry.fileName, mapping, platformDefault);
  entry.payload = parsed.payload;
  entry.columns = parsed.columns;
  entry.mapping = parsed.mapping;
  entry.platformDefault = platformDefault;
  entry.createdAt = Date.now();
  previewStore.set(token, entry);

  res.json({
    success: true,
    token,
    message: `Se han procesado ${parsed.payload.reservations.length} reservas para revisión antes de importar.`,
    reservationsToImport: parsed.payload.reservations.length,
    withdrawalsToImport: parsed.payload.withdrawals.length,
    reservationsSkipped: parsed.payload.reservationsSkipped,
    withdrawalsSkipped: parsed.payload.withdrawalsSkipped,
    errors: parsed.payload.errors,
    reservations: parsed.payload.reservations,
    columns: parsed.columns,
    mapping: parsed.mapping,
    platformDefault,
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
  const payload = (await parseWorkbookToPayload(workbook, req.file.originalname ?? "")).payload;
  const result = await confirmPayloadImport(payload);
  res.json(result);
});

export default router;
