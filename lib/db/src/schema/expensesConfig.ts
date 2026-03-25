import { pgTable, serial, numeric, timestamp, date } from "drizzle-orm/pg-core";
import { z } from "zod";

export const expensesConfigTable = pgTable("expenses_config", {
  id: serial("id").primaryKey(),
  effectiveFrom: date("effective_from").notNull().unique(),
  monthlyAmount: numeric("monthly_amount", { precision: 10, scale: 2 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertExpensesConfigSchema = z.object({
  effectiveFrom: z.string().min(1, "Fecha requerida"),
  monthlyAmount: z.coerce.number().min(0),
});

export type InsertExpensesConfig = z.infer<typeof insertExpensesConfigSchema>;
export type ExpensesConfig = typeof expensesConfigTable.$inferSelect;
