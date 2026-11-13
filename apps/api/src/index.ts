import "./load-env";
import app from "./app";
import { logger } from "./lib/logger";
import { backfillMissingCleanings, backfillFutureCleaningCosts } from "./lib/backfill";
import { seedDefaultPricing } from "./lib/pricing";
import { startRecurringExpenseScheduler } from "./lib/recurring-expenses";

const rawPort = process.env["PORT"] || "3000";

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
  startRecurringExpenseScheduler();
  seedDefaultPricing().then(() => {
    backfillMissingCleanings();
    backfillFutureCleaningCosts();
  });
});
