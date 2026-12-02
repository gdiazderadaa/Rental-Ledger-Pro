import { pgTable, serial, text, integer, numeric, timestamp, date, boolean } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { z } from "zod";

export const reservationsTable = pgTable("reservations", {
  id: serial("id").primaryKey(),
  platform: text("platform").notNull(),
  status: text("status").notNull().default("active"),
  guestName: text("guest_name").notNull(),
  bookingDate: date("booking_date").notNull().default(sql`CURRENT_DATE`),
  checkIn: date("check_in").notNull(),
  checkOut: date("check_out").notNull(),
  nights: integer("nights").notNull(),
  grossAmount: numeric("gross_amount", { precision: 10, scale: 2 }).notNull(),
  bookingGrossAmount: numeric("booking_gross_amount", { precision: 10, scale: 2 }),
  guestPaidAmount: numeric("guest_paid_amount", { precision: 10, scale: 2 }),
  guestServiceFee: numeric("guest_service_fee", { precision: 10, scale: 2 }),
  platformFee: numeric("platform_fee", { precision: 10, scale: 2 }).notNull(),
  netAmount: numeric("net_amount", { precision: 10, scale: 2 }).notNull(),
  cleaningCost: numeric("cleaning_cost", { precision: 10, scale: 2 }).notNull(),
  guestsCount: integer("guests_count").notNull().default(1),
  childrenCount: integer("children_count").notNull().default(0),
  babiesCount: integer("babies_count").notNull().default(0),
  needsCrib: boolean("needs_crib").notNull().default(false),
  needsHighChair: boolean("needs_high_chair").notNull().default(false),
  needsBabyBath: boolean("needs_baby_bath").notNull().default(false),
  notes: text("notes"),
  year: integer("year").notNull(),
  month: integer("month").notNull(),
  externalReservationId: text("external_reservation_id"),
  externalConfirmationCode: text("external_confirmation_code"),
  syncSource: text("sync_source"),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertReservationSchema = z.object({
  platform: z.enum(["booking", "airbnb", "vrbo", "private", "own"]),
  status: z.enum(["active", "cancelled"]).optional(),
  guestName: z.string().min(1),
  bookingDate: z.string().optional(),
  checkIn: z.string(),
  checkOut: z.string(),
  grossAmount: z.coerce.number().min(0),
  bookingGrossAmount: z.coerce.number().min(0).optional(),
  guestPaidAmount: z.preprocess(
    (value) => value === "" || value == null ? undefined : value,
    z.coerce.number().min(0).optional(),
  ),
  guestServiceFee: z.preprocess(
    (value) => value === "" || value == null ? undefined : value,
    z.coerce.number().min(0).optional(),
  ),
  platformFee: z.coerce.number().min(0),
  cleaningCost: z.coerce.number().min(0),
  guestsCount: z.coerce.number().int().min(1).optional(),
  childrenCount: z.coerce.number().int().min(0).optional(),
  babiesCount: z.coerce.number().int().min(0).optional(),
  needsCrib: z.boolean().optional(),
  needsHighChair: z.boolean().optional(),
  needsBabyBath: z.boolean().optional(),
  notes: z.string().nullable().optional(),
});

export type InsertReservation = z.infer<typeof insertReservationSchema>;
export type Reservation = typeof reservationsTable.$inferSelect;
