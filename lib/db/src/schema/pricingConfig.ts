import { pgTable, serial, numeric, timestamp, integer, date } from "drizzle-orm/pg-core";
import { z } from "zod";

export const pricingConfigTable = pgTable("pricing_config", {
  id: serial("id").primaryKey(),
  effectiveFrom: date("effective_from").notNull().unique(),
  shortStayCost: numeric("short_stay_cost", { precision: 10, scale: 2 }).notNull(),
  longStayCost: numeric("long_stay_cost", { precision: 10, scale: 2 }).notNull(),
  nightsThreshold: integer("nights_threshold").notNull().default(15),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertPricingConfigSchema = z.object({
  effectiveFrom: z.string().min(1, "Fecha requerida"),
  shortStayCost: z.coerce.number().min(0),
  longStayCost: z.coerce.number().min(0),
  nightsThreshold: z.coerce.number().int().min(1).max(365).default(15),
});

export type InsertPricingConfig = z.infer<typeof insertPricingConfigSchema>;
export type PricingConfig = typeof pricingConfigTable.$inferSelect;
