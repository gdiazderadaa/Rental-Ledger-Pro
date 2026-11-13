import { pgEnum, pgTable, serial, text, numeric, date, timestamp } from "drizzle-orm/pg-core";
import { z } from "zod";

export const taxTypeEnum = pgEnum("tax_type", ["irnr", "output_vat"]);

export const taxConfigTable = pgTable("tax_config", {
  id: serial("id").primaryKey(),
  taxType: taxTypeEnum("tax_type").notNull().default("irnr"),
  concept: text("concept").notNull(),
  percentage: numeric("percentage", { precision: 5, scale: 2 }).notNull(),
  effectiveFrom: date("effective_from").notNull(),
  effectiveTo: date("effective_to"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertTaxConfigSchema = z.object({
  taxType: z.enum(["irnr", "output_vat"]).default("irnr"),
  concept: z.string().min(1, "Concepto es requerido"),
  percentage: z.coerce.number().min(0, "El porcentaje debe ser mayor o igual a 0").max(100, "El porcentaje no puede exceder 100"),
  effectiveFrom: z.string().min(1, "Fecha de inicio requerida"),
  effectiveTo: z.string().optional().transform((value) => value || undefined),
});

export type InsertTaxConfig = z.infer<typeof insertTaxConfigSchema>;
export type TaxConfig = typeof taxConfigTable.$inferSelect;
