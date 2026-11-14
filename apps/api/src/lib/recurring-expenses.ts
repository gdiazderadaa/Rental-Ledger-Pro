import {
  and,
  asc,
  db,
  eq,
  expensesTable,
  recurringExpenseAmountsTable,
  recurringExpensesTable,
} from "@workspace/db";
import { logger } from "./logger";

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function dateInExpensesTimeZone(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: process.env.EXPENSES_TIME_ZONE ?? "Europe/Madrid",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function occurrenceDate(year: number, month: number, day: number): string {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return isoDate(new Date(Date.UTC(year, month - 1, Math.min(day, lastDay))));
}

async function notifyExpense(expense: { id: number; concept: string; date: string; amount: string }) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EXPENSES_EMAIL_FROM;
  const to = process.env.EXPENSES_EMAIL_TO;
  if (!apiKey || !from || !to) {
    throw new Error("Email no configurado: define RESEND_API_KEY, EXPENSES_EMAIL_FROM y EXPENSES_EMAIL_TO");
  }

  const appUrl = process.env.WEB_APP_URL?.replace(/\/$/, "");
  const reviewUrl = appUrl ? `${appUrl}/gastos?pending=${expense.id}` : null;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject: `Gasto recurrente pendiente de revisar: ${expense.concept}`,
      text: [
        `Se ha preparado un gasto recurrente para revisar.`,
        `Concepto: ${expense.concept}`,
        `Fecha prevista: ${expense.date}`,
        `Importe sugerido: ${Number(expense.amount).toFixed(2)} EUR`,
        reviewUrl ? `Revisar gasto: ${reviewUrl}` : null,
      ].filter(Boolean).join("\n"),
    }),
  });

  if (!response.ok) {
    const responseText = await response.text();
    throw new Error(`Resend respondió ${response.status}: ${responseText}`);
  }
}

export async function generateDueRecurringExpenses(now = new Date()) {
  const today = dateInExpensesTimeZone(now);
  const recurrences = await db
    .select()
    .from(recurringExpensesTable)
    .where(eq(recurringExpensesTable.active, true));

  for (const recurrence of recurrences) {
    const currentMonth = Number(today.slice(5, 7));
    const currentYear = Number(today.slice(0, 4));
    if (
      (recurrence.frequency === "annual" && recurrence.monthOfYear !== currentMonth) ||
      (recurrence.frequency === "quarterly" &&
        (recurrence.monthOfYear == null || (currentMonth - recurrence.monthOfYear + 12) % 3 !== 0))
    ) continue;

    const amountRows = await db
      .select()
      .from(recurringExpenseAmountsTable)
      .where(eq(recurringExpenseAmountsTable.recurrenceId, recurrence.id))
      .orderBy(asc(recurringExpenseAmountsTable.effectiveFrom));

    const scheduledFor = occurrenceDate(currentYear, currentMonth, recurrence.dayOfMonth);
    if (
      recurrence.startDate > scheduledFor ||
      scheduledFor > today ||
      (recurrence.endDate && scheduledFor > recurrence.endDate)
    ) continue;

    const applicableAmount = amountRows.filter((amount) => amount.effectiveFrom <= scheduledFor).at(-1);
    if (!applicableAmount) continue;

    const [expense] = await db
      .insert(expensesTable)
      .values({
        concept: recurrence.concept,
        date: scheduledFor,
        amount: applicableAmount.amount,
        vatTreatment: recurrence.vatTreatment,
        vatRate: recurrence.vatRate,
        vatDeductible: recurrence.vatDeductible,
        status: "pending",
        notes: recurrence.notes,
        recurrenceId: recurrence.id,
        scheduledFor,
        emailNotificationStatus: recurrence.emailNotification ? "pending" : "not_requested",
        year: Number(scheduledFor.slice(0, 4)),
        month: Number(scheduledFor.slice(5, 7)),
      })
      .onConflictDoNothing({
        target: [expensesTable.recurrenceId, expensesTable.scheduledFor],
      })
      .returning();

    if (expense && recurrence.emailNotification) {
      try {
        await notifyExpense(expense);
        await db.update(expensesTable)
          .set({ emailNotificationStatus: "sent", emailNotificationError: null })
          .where(eq(expensesTable.id, expense.id));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.error({ expenseId: expense.id, recurrenceId: recurrence.id, err: message }, "Could not send recurring expense notification");
        await db.update(expensesTable)
          .set({ emailNotificationStatus: "failed", emailNotificationError: message })
          .where(eq(expensesTable.id, expense.id));
      }
    }
  }
}

export function startRecurringExpenseScheduler() {
  const run = () => {
    generateDueRecurringExpenses().catch((error: unknown) => {
      logger.error({ err: error }, "Recurring expense generation failed");
    });
  };
  run();
  return setInterval(run, 60 * 60 * 1000);
}

export async function resendExpenseNotification(expenseId: number) {
  const [expense] = await db
    .select()
    .from(expensesTable)
    .where(and(eq(expensesTable.id, expenseId), eq(expensesTable.status, "pending")));
  if (!expense || expense.recurrenceId == null) return null;

  await notifyExpense(expense);
  const [updated] = await db
    .update(expensesTable)
    .set({ emailNotificationStatus: "sent", emailNotificationError: null })
    .where(eq(expensesTable.id, expenseId))
    .returning();
  return updated;
}
