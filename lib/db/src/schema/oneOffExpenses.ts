import { pgTable, serial, numeric, timestamp, date, text, integer } from "drizzle-orm/pg-core";
import { z } from "zod";

export const oneOffExpensesTable = pgTable("one_off_expenses", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
  concept: text("concept").notNull(),
  notes: text("notes"),
  year: integer("year").notNull(),
  month: integer("month").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertOneOffExpenseSchema = z.object({
  date: z.string().min(1, "Fecha requerida"),
  amount: z.coerce.number().min(0.01, "El importe debe ser mayor que 0"),
  concept: z.string().trim().min(1, "Concepto requerido"),
  notes: z.string().trim().nullable().optional(),
});

export type InsertOneOffExpense = z.infer<typeof insertOneOffExpenseSchema>;
export type OneOffExpense = typeof oneOffExpensesTable.$inferSelect;
