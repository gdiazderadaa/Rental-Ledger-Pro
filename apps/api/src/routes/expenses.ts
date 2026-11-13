import { Router, type IRouter } from "express";
import {
  and,
  asc,
  db,
  desc,
  eq,
  expensesTable,
  gte,
  insertExpenseSchema,
  insertRecurringExpenseSchema,
  lte,
  recurringExpenseAmountsTable,
  recurringExpensesTable,
} from "@workspace/db";
import { resendExpenseNotification } from "../lib/recurring-expenses";

const router: IRouter = Router();

function mapExpense(expense: typeof expensesTable.$inferSelect) {
  return {
    ...expense,
    amount: Number(expense.amount),
    vatRate: expense.vatRate == null ? null : Number(expense.vatRate),
  };
}

function mapRecurring(expense: typeof recurringExpensesTable.$inferSelect, amount?: string | null) {
  return {
    ...expense,
    vatRate: expense.vatRate == null ? null : Number(expense.vatRate),
    amount: amount == null ? null : Number(amount),
  };
}

router.get("/expenses", async (req, res) => {
  const year = req.query.year ? Number(req.query.year) : undefined;
  const status = req.query.status === "pending" || req.query.status === "confirmed"
    ? req.query.status
    : undefined;
  const rows = await db.select().from(expensesTable).where(and(
    year ? eq(expensesTable.year, year) : undefined,
    status ? eq(expensesTable.status, status) : undefined,
  )).orderBy(desc(expensesTable.date), desc(expensesTable.id));
  res.json(rows.map(mapExpense));
});

router.post("/expenses", async (req, res) => {
  const parsed = insertExpenseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const data = parsed.data;
  const year = Number(data.date.slice(0, 4));
  const month = Number(data.date.slice(5, 7));
  const [row] = await db.insert(expensesTable).values({
    ...data,
    date: data.date,
    amount: data.amount.toString(),
    vatRate: data.vatRate == null ? null : data.vatRate.toString(),
    notes: data.notes ?? null,
    documentType: data.documentType ?? null,
    status: data.status ?? "confirmed",
    year,
    month,
  }).returning();
  res.status(201).json(mapExpense(row));
});

router.put("/expenses/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Identificador de gasto no válido" });
    return;
  }
  const parsed = insertExpenseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const data = parsed.data;
  const [row] = await db.update(expensesTable).set({
    concept: data.concept,
    date: data.date,
    amount: data.amount.toString(),
    vatTreatment: data.vatTreatment,
    vatRate: data.vatRate == null ? null : data.vatRate.toString(),
    vatDeductible: data.vatDeductible,
    notes: data.notes ?? null,
    documentType: data.documentType ?? null,
    status: data.status ?? "confirmed",
    year: Number(data.date.slice(0, 4)),
    month: Number(data.date.slice(5, 7)),
  }).where(eq(expensesTable.id, id)).returning();
  if (!row) {
    res.status(404).json({ error: "Gasto no encontrado" });
    return;
  }
  res.json(mapExpense(row));
});

router.delete("/expenses/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Identificador de gasto no válido" });
    return;
  }
  const [row] = await db.delete(expensesTable).where(eq(expensesTable.id, id)).returning({ id: expensesTable.id });
  if (!row) {
    res.status(404).json({ error: "Gasto no encontrado" });
    return;
  }
  res.status(204).send();
});

router.get("/recurring-expenses", async (_req, res) => {
  const recurring = await db.select().from(recurringExpensesTable).orderBy(asc(recurringExpensesTable.concept));
  const amountRows = await db.select().from(recurringExpenseAmountsTable)
    .orderBy(asc(recurringExpenseAmountsTable.effectiveFrom));
  res.json(recurring.map((item) => {
    const amounts = amountRows.filter((amount) => amount.recurrenceId === item.id);
    return { ...mapRecurring(item, amounts.at(-1)?.amount), amounts: amounts.map((amount) => ({
      id: amount.id,
      amount: Number(amount.amount),
      effectiveFrom: amount.effectiveFrom,
    })) };
  }));
});

router.post("/recurring-expenses", async (req, res) => {
  const parsed = insertRecurringExpenseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const data = parsed.data;
  if (data.amountEffectiveFrom < data.startDate) {
    res.status(400).json({ error: "El importe no puede entrar en vigor antes del inicio del gasto recurrente" });
    return;
  }
  const [row] = await db.transaction(async (tx) => {
    const [recurrence] = await tx.insert(recurringExpensesTable).values({
      concept: data.concept,
      frequency: data.frequency,
      dayOfMonth: data.dayOfMonth,
      monthOfYear: data.monthOfYear ?? null,
      startDate: data.startDate,
      endDate: data.endDate ?? null,
      vatTreatment: data.vatTreatment,
      vatRate: data.vatRate == null ? null : data.vatRate.toString(),
      vatDeductible: data.vatDeductible,
      emailNotification: data.emailNotification,
      notes: data.notes ?? null,
    }).returning();
    await tx.insert(recurringExpenseAmountsTable).values({
      recurrenceId: recurrence.id,
      amount: data.amount.toString(),
      effectiveFrom: data.amountEffectiveFrom,
    });
    return [recurrence];
  });
  res.status(201).json(mapRecurring(row, data.amount.toString()));
});

router.put("/recurring-expenses/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Identificador de gasto recurrente no válido" });
    return;
  }
  const parsed = insertRecurringExpenseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const data = parsed.data;
  if (data.amountEffectiveFrom < data.startDate) {
    res.status(400).json({ error: "El importe no puede entrar en vigor antes del inicio del gasto recurrente" });
    return;
  }

  const row = await db.transaction(async (tx) => {
    const [recurrence] = await tx.update(recurringExpensesTable).set({
      concept: data.concept,
      frequency: data.frequency,
      dayOfMonth: data.dayOfMonth,
      monthOfYear: data.monthOfYear ?? null,
      startDate: data.startDate,
      endDate: data.endDate ?? null,
      vatTreatment: data.vatTreatment,
      vatRate: data.vatRate == null ? null : data.vatRate.toString(),
      vatDeductible: data.vatDeductible,
      emailNotification: data.emailNotification,
      notes: data.notes ?? null,
    }).where(eq(recurringExpensesTable.id, id)).returning();
    if (!recurrence) return null;

    const [existingAmount] = await tx.select({ id: recurringExpenseAmountsTable.id })
      .from(recurringExpenseAmountsTable)
      .where(and(
        eq(recurringExpenseAmountsTable.recurrenceId, id),
        eq(recurringExpenseAmountsTable.effectiveFrom, data.amountEffectiveFrom),
      ));
    if (existingAmount) {
      await tx.update(recurringExpenseAmountsTable).set({ amount: data.amount.toString() })
        .where(eq(recurringExpenseAmountsTable.id, existingAmount.id));
    } else {
      await tx.insert(recurringExpenseAmountsTable).values({
        recurrenceId: id,
        amount: data.amount.toString(),
        effectiveFrom: data.amountEffectiveFrom,
      });
    }
    return recurrence;
  });
  if (!row) {
    res.status(404).json({ error: "Gasto recurrente no encontrado" });
    return;
  }
  res.json(mapRecurring(row, data.amount.toString()));
});

router.patch("/recurring-expenses/:id/active", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0 || typeof req.body.active !== "boolean") {
    res.status(400).json({ error: "Se requiere un identificador y un estado válido" });
    return;
  }
  const [row] = await db.update(recurringExpensesTable).set({ active: req.body.active })
    .where(eq(recurringExpensesTable.id, id)).returning();
  if (!row) {
    res.status(404).json({ error: "Gasto recurrente no encontrado" });
    return;
  }
  res.json(mapRecurring(row));
});

router.post("/expenses/:id/resend-notification", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Identificador de gasto no válido" });
    return;
  }
  try {
    const row = await resendExpenseNotification(id);
    if (!row) {
      res.status(404).json({ error: "Gasto pendiente recurrente no encontrado" });
      return;
    }
    res.json(mapExpense(row));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(502).json({ error: `No se pudo enviar el correo: ${message}` });
  }
});

router.get("/expenses/vat-summary", async (req, res) => {
  const year = Number(req.query.year);
  const quarter = Number(req.query.quarter);
  if (!Number.isInteger(year) || !Number.isInteger(quarter) || quarter < 1 || quarter > 4) {
    res.status(400).json({ error: "Año y trimestre válidos requeridos" });
    return;
  }
  const startMonth = (quarter - 1) * 3 + 1;
  const endMonth = startMonth + 2;
  const rows = await db.select().from(expensesTable).where(and(
    eq(expensesTable.status, "confirmed"),
    eq(expensesTable.year, year),
    gte(expensesTable.month, startMonth),
    lte(expensesTable.month, endMonth),
  )).orderBy(asc(expensesTable.date));

  const included = rows.map(mapExpense);
  const vatIdentified = included.reduce((sum, expense) => {
    if (expense.vatTreatment !== "with_vat" || expense.vatRate == null) return sum;
    return sum + Math.round(expense.amount * expense.vatRate / (100 + expense.vatRate) * 100) / 100;
  }, 0);
  const vatDeductible = included.reduce((sum, expense) => {
    if (!expense.vatDeductible || expense.vatTreatment !== "with_vat" || expense.vatRate == null) return sum;
    return sum + Math.round(expense.amount * expense.vatRate / (100 + expense.vatRate) * 100) / 100;
  }, 0);
  res.json({
    year,
    quarter,
    expenseCount: included.length,
    vatIdentified: Math.round(vatIdentified * 100) / 100,
    vatDeductible: Math.round(vatDeductible * 100) / 100,
    expenses: included,
  });
});

export default router;
