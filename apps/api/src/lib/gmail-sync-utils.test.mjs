import test from "node:test";
import assert from "node:assert/strict";
import { fetchAvailableGmailMessages } from "./gmail-sync-utils.js";

const parsed = (message) => ({ id: message.id, platform: "airbnb" });
const message = (id) => ({ id });

test("skips unavailable messages and continues processing remaining IDs", async () => {
  const fetched = [];
  const result = await fetchAvailableGmailMessages(
    ["old-message", "available-message", "deleted-message"],
    async (id) => {
      fetched.push(id);
      if (id !== "available-message") {
        const error = new Error("Message not found");
        error.status = 404;
        throw error;
      }
      return message(id);
    },
    parsed,
  );

  assert.deepEqual(fetched, ["old-message", "available-message", "deleted-message"]);
  assert.deepEqual(result.items, [{ message: message("available-message"), parsed: parsed(message("available-message")) }]);
  assert.deepEqual(result.unavailableIds, ["old-message", "deleted-message"]);
});

test("deduplicates IDs before fetching", async () => {
  const fetched = [];
  const result = await fetchAvailableGmailMessages(
    ["same-id", "same-id"],
    async (id) => {
      fetched.push(id);
      return message(id);
    },
    parsed,
  );

  assert.deepEqual(fetched, ["same-id"]);
  assert.equal(result.items.length, 1);
  assert.deepEqual(result.unavailableIds, []);
});

test("ignores messages that do not match a supported reservation parser", async () => {
  const result = await fetchAvailableGmailMessages(
    ["unrelated"],
    async (id) => message(id),
    () => null,
  );

  assert.deepEqual(result.items, []);
  assert.deepEqual(result.unavailableIds, []);
});

test("does not swallow non-404 Gmail API errors", async () => {
  const rateLimit = new Error("Rate limit exceeded");
  rateLimit.status = 429;

  await assert.rejects(
    fetchAvailableGmailMessages(["message"], async () => { throw rateLimit; }, parsed),
    (error) => error === rateLimit,
  );
});
