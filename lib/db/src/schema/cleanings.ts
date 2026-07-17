import { pgTable, serial, text, integer, numeric, timestamp, date, boolean } from "drizzle-orm/pg-core";
import { z } from "zod";

const DEFAULT_CLEANER_NAME = "Nevi";

const cleanerNameSchema = z
  .string()
  .trim()
  .nullable()
  .optional()
  .transform((value) => {
    const normalized = (value ?? "").trim();
    return normalized.length > 0 ? normalized : DEFAULT_CLEANER_NAME;
  });

export const cleaningsTable = pgTable("cleanings", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  cost: numeric("cost", { precision: 10, scale: 2 }).notNull(),
  cleanerName: text("cleaner_name").notNull().default(DEFAULT_CLEANER_NAME),
  reservationId: integer("reservation_id"),
  paid: boolean("paid").default(false).notNull(),
  paidAt: timestamp("paid_at"),
  notes: text("notes"),
  year: integer("year").notNull(),
  month: integer("month").notNull(),
  isCustomPrice: boolean("is_custom_price").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertCleaningSchema = z.object({
  date: z.string().min(1),
  cost: z.coerce.number().min(0),
  cleanerName: cleanerNameSchema,
  reservationId: z.coerce.number().nullable().optional(),
  notes: z.string().nullable().optional(),
  isCustomPrice: z.boolean().optional().default(false),
});

export type InsertCleaning = z.infer<typeof insertCleaningSchema>;
export type Cleaning = typeof cleaningsTable.$inferSelect;

export const withdrawalsTable = pgTable("withdrawals", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
  cleanerName: text("cleaner_name").notNull().default(DEFAULT_CLEANER_NAME),
  notes: text("notes"),
  year: integer("year").notNull(),
  month: integer("month").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertWithdrawalSchema = z.object({
  date: z.string().min(1),
  amount: z.coerce.number().min(0.01),
  cleanerName: cleanerNameSchema,
  notes: z.string().nullable().optional(),
});

export type InsertWithdrawal = z.infer<typeof insertWithdrawalSchema>;
export type Withdrawal = typeof withdrawalsTable.$inferSelect;
