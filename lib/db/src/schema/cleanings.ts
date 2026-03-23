import { pgTable, serial, text, integer, numeric, timestamp, date, boolean } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const cleaningsTable = pgTable("cleanings", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  cost: numeric("cost", { precision: 10, scale: 2 }).notNull(),
  cleanerName: text("cleaner_name"),
  reservationId: integer("reservation_id"),
  paid: boolean("paid").default(false).notNull(),
  paidAt: timestamp("paid_at"),
  notes: text("notes"),
  year: integer("year").notNull(),
  month: integer("month").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertCleaningSchema = createInsertSchema(cleaningsTable).omit({
  id: true,
  createdAt: true,
  paid: true,
  paidAt: true,
  year: true,
  month: true,
}).extend({
  date: z.string(),
  cost: z.coerce.number().min(0),
  cleanerName: z.string().nullable().optional(),
  reservationId: z.coerce.number().nullable().optional(),
  notes: z.string().nullable().optional(),
});

export type InsertCleaning = z.infer<typeof insertCleaningSchema>;
export type Cleaning = typeof cleaningsTable.$inferSelect;

export const withdrawalsTable = pgTable("withdrawals", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
  notes: text("notes"),
  year: integer("year").notNull(),
  month: integer("month").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertWithdrawalSchema = createInsertSchema(withdrawalsTable).omit({
  id: true,
  createdAt: true,
  year: true,
  month: true,
}).extend({
  date: z.string(),
  amount: z.coerce.number().min(0.01),
  notes: z.string().nullable().optional(),
});

export type InsertWithdrawal = z.infer<typeof insertWithdrawalSchema>;
export type Withdrawal = typeof withdrawalsTable.$inferSelect;
