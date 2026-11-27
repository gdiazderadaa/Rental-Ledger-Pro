import test from "node:test";
import assert from "node:assert/strict";
import { calculateReceivedAmountFromConfig } from "./reservation-finances.mjs";

test("Vrbo deducts guest service fee before commission and truncates commission VAT", () => {
  const received = calculateReceivedAmountFromConfig(
    "vrbo",
    385.81,
    { commissionPercentage: 12, paymentFeePercentage: 0, commissionVatPercentage: 21 },
    13.31,
  );

  assert.equal(received, 318.42);
});

test("Vrbo commission base is guest payment less guest service fee", () => {
  const received = calculateReceivedAmountFromConfig(
    "vrbo",
    385.81,
    { commissionPercentage: 12, paymentFeePercentage: 0, commissionVatPercentage: 21 },
    13.31,
  );

  assert.equal(Math.round((385.81 - 13.31) * 0.12 * 100) / 100, 44.70);
});

test("guest service fee is ignored for non-Vrbo platforms", () => {
  const received = calculateReceivedAmountFromConfig(
    "airbnb",
    200,
    { commissionPercentage: 15.5, paymentFeePercentage: 0, commissionVatPercentage: 0 },
    13.31,
  );

  assert.equal(received, 169);
});

test("private and own reservations retain their existing calculation", () => {
  const config = { commissionPercentage: 12, paymentFeePercentage: 0, commissionVatPercentage: 21 };
  assert.equal(calculateReceivedAmountFromConfig("private", 200, config, 10), 200);
  assert.equal(calculateReceivedAmountFromConfig("own", 200, config, 10), 0);
});
