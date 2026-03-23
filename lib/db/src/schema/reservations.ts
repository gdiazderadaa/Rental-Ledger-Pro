import { pgTable, serial, text, integer, numeric, timestamp, date } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const reservationsTable = pgTable("reservations", {
  id: serial("id").primaryKey(),
  platform: text("platform").notNull(),
  guestName: text("guest_name").notNull(),
  checkIn: date("check_in").notNull(),
  checkOut: date("check_out").notNull(),
  nights: integer("nights").notNull(),
  grossAmount: numeric("gross_amount", { precision: 10, scale: 2 }).notNull(),
  platformFee: numeric("platform_fee", { precision: 10, scale: 2 }).notNull(),
  netAmount: numeric("net_amount", { precision: 10, scale: 2 }).notNull(),
  cleaningCost: numeric("cleaning_cost", { precision: 10, scale: 2 }).notNull(),
  notes: text("notes"),
  year: integer("year").notNull(),
  month: integer("month").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertReservationSchema = createInsertSchema(reservationsTable).omit({
  id: true,
  createdAt: true,
  nights: true,
  netAmount: true,
  year: true,
  month: true,
}).extend({
  platform: z.enum(["booking", "airbnb", "private", "own"]),
  guestName: z.string().min(1),
  checkIn: z.string(),
  checkOut: z.string(),
  grossAmount: z.coerce.number().min(0),
  platformFee: z.coerce.number().min(0),
  cleaningCost: z.coerce.number().min(0),
  notes: z.string().nullable().optional(),
});

export type InsertReservation = z.infer<typeof insertReservationSchema>;
export type Reservation = typeof reservationsTable.$inferSelect;
