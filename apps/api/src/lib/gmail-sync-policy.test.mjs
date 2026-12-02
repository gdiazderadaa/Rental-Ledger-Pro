import test from "node:test";
import assert from "node:assert/strict";
import { shouldInitializeGmailHistoryCursor } from "./gmail-sync-policy.js";

test("initializes the Gmail history cursor when no sync state exists", () => {
  assert.equal(shouldInitializeGmailHistoryCursor(undefined), true);
  assert.equal(shouldInitializeGmailHistoryCursor(null), true);
  assert.equal(shouldInitializeGmailHistoryCursor(""), true);
  assert.equal(shouldInitializeGmailHistoryCursor("   "), true);
});

test("does not reinitialize an existing Gmail history cursor on OAuth reconnect", () => {
  assert.equal(shouldInitializeGmailHistoryCursor("3310"), false);
  assert.equal(shouldInitializeGmailHistoryCursor("987654321"), false);
});
