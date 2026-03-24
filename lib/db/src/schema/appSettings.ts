import { pgTable, serial, numeric } from "drizzle-orm/pg-core";
import { z } from "zod";

export const appSettingsTable = pgTable("app_settings", {
  id: serial("id").primaryKey(),
  monthlyExpenses: numeric("monthly_expenses", { precision: 10, scale: 2 }).notNull().default("670"),
});

export const updateAppSettingsSchema = z.object({
  monthlyExpenses: z.coerce.number().min(0),
});

export type AppSettings = typeof appSettingsTable.$inferSelect;
