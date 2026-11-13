import { pgTable, serial, text, numeric, timestamp } from "drizzle-orm/pg-core";
import { z } from "zod";

export const platformCommissionConfigTable = pgTable("platform_commission_config", {
  id: serial("id").primaryKey(),
  platform: text("platform").notNull().unique(),
  commissionPercentage: numeric("commission_percentage", { precision: 5, scale: 2 }).notNull(),
  paymentFeePercentage: numeric("payment_fee_percentage", { precision: 5, scale: 2 }).notNull().default("0"),
  commissionVatPercentage: numeric("commission_vat_percentage", { precision: 5, scale: 2 }).notNull().default("0"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertPlatformCommissionConfigSchema = z.object({
  commissionPercentage: z.coerce.number().min(0).max(100),
  paymentFeePercentage: z.coerce.number().min(0).max(100),
  commissionVatPercentage: z.coerce.number().min(0).max(100),
});

export type PlatformCommissionConfig = typeof platformCommissionConfigTable.$inferSelect;
