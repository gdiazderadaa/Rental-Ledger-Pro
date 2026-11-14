import {
  boolean,
  date,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { z } from "zod";

export const expenseVatTreatmentEnum = pgEnum("expense_vat_treatment", [
  "with_vat",
  "no_vat",
  "unknown",
]);
export const expenseStatusEnum = pgEnum("expense_status", ["pending", "confirmed"]);
export const recurringFrequencyEnum = pgEnum("recurring_frequency", ["monthly", "quarterly", "annual"]);

export const expensesTable = pgTable(
  "expenses",
  {
    id: serial("id").primaryKey(),
    concept: text("concept").notNull(),
    date: date("date").notNull(),
    amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
    vatTreatment: expenseVatTreatmentEnum("vat_treatment").notNull().default("unknown"),
    vatRate: numeric("vat_rate", { precision: 5, scale: 2 }),
    vatDeductible: boolean("vat_deductible").notNull().default(false),
    status: expenseStatusEnum("status").notNull().default("confirmed"),
    notes: text("notes"),
    documentType: text("document_type"),
    isLegacyOneOff: boolean("is_legacy_one_off").notNull().default(false),
    recurrenceId: integer("recurrence_id").references(() => recurringExpensesTable.id, { onDelete: "set null" }),
    scheduledFor: date("scheduled_for"),
    emailNotificationStatus: text("email_notification_status").notNull().default("not_requested"),
    emailNotificationError: text("email_notification_error"),
    year: integer("year").notNull(),
    month: integer("month").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => ({
    dateIdx: index("expenses_date_idx").on(table.date),
    recurrenceScheduleUnique: uniqueIndex("expenses_recurrence_schedule_unique").on(
      table.recurrenceId,
      table.scheduledFor,
    ),
  }),
);

export const recurringExpensesTable = pgTable("recurring_expenses", {
  id: serial("id").primaryKey(),
  concept: text("concept").notNull(),
  frequency: recurringFrequencyEnum("frequency").notNull(),
  dayOfMonth: integer("day_of_month").notNull(),
  monthOfYear: integer("month_of_year"),
  startDate: date("start_date").notNull(),
  endDate: date("end_date"),
  vatTreatment: expenseVatTreatmentEnum("vat_treatment").notNull().default("unknown"),
  vatRate: numeric("vat_rate", { precision: 5, scale: 2 }),
  vatDeductible: boolean("vat_deductible").notNull().default(false),
  emailNotification: boolean("email_notification").notNull().default(true),
  notes: text("notes"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const recurringExpenseAmountsTable = pgTable(
  "recurring_expense_amounts",
  {
    id: serial("id").primaryKey(),
    recurrenceId: integer("recurrence_id")
      .notNull()
      .references(() => recurringExpensesTable.id, { onDelete: "cascade" }),
    amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
    effectiveFrom: date("effective_from").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => ({
    recurrenceEffectiveUnique: uniqueIndex("recurring_expense_amounts_effective_unique").on(
      table.recurrenceId,
      table.effectiveFrom,
    ),
  }),
);

const vatFieldsSchema = z
  .object({
    vatTreatment: z.enum(["with_vat", "no_vat", "unknown"]),
    vatRate: z.coerce.number().min(0).max(100).nullable().optional(),
    vatDeductible: z.boolean().default(false),
  })
  .superRefine((value, context) => {
    if (value.vatTreatment === "with_vat" && value.vatRate == null) {
      context.addIssue({ code: "custom", path: ["vatRate"], message: "Indica el porcentaje de IVA" });
    }
    if (value.vatTreatment !== "with_vat" && value.vatRate != null) {
      context.addIssue({ code: "custom", path: ["vatRate"], message: "El porcentaje solo aplica si el gasto lleva IVA" });
    }
    if (value.vatTreatment !== "with_vat" && value.vatDeductible) {
      context.addIssue({ code: "custom", path: ["vatDeductible"], message: "Solo se puede deducir IVA en gastos con IVA" });
    }
  });

const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Fecha no válida");

export const insertExpenseSchema = z
  .object({
    concept: z.string().trim().min(1, "Concepto requerido"),
    date: isoDateSchema,
    amount: z.coerce.number().min(0.01, "El importe debe ser mayor que 0"),
    notes: z.string().trim().nullable().optional(),
    documentType: z.string().trim().nullable().optional(),
    status: z.enum(["pending", "confirmed"]).optional(),
  })
  .and(vatFieldsSchema);

export const insertRecurringExpenseSchema = z
  .object({
    concept: z.string().trim().min(1, "Concepto requerido"),
    frequency: z.enum(["monthly", "quarterly", "annual"]),
    dayOfMonth: z.coerce.number().int().min(1).max(31),
    monthOfYear: z.coerce.number().int().min(1).max(12).nullable().optional(),
    startDate: isoDateSchema,
    endDate: isoDateSchema.nullable().optional(),
    amount: z.coerce.number().min(0.01, "El importe debe ser mayor que 0"),
    amountEffectiveFrom: isoDateSchema,
    emailNotification: z.boolean().default(true),
    notes: z.string().trim().nullable().optional(),
  })
  .and(vatFieldsSchema)
  .superRefine((value, context) => {
    if (value.frequency !== "monthly" && value.monthOfYear == null) {
      context.addIssue({ code: "custom", path: ["monthOfYear"], message: "Indica el mes de inicio del ciclo" });
    }
    if (value.frequency === "monthly" && value.monthOfYear != null) {
      context.addIssue({ code: "custom", path: ["monthOfYear"], message: "El mes solo aplica a recurrencias anuales" });
    }
    if (value.endDate && value.endDate < value.startDate) {
      context.addIssue({ code: "custom", path: ["endDate"], message: "La fecha final debe ser posterior al inicio" });
    }
  });

export type Expense = typeof expensesTable.$inferSelect;
export type RecurringExpense = typeof recurringExpensesTable.$inferSelect;
