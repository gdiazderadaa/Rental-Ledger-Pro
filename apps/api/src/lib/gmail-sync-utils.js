/**
 * Fetch Gmail messages by their stable message IDs.
 *
 * Gmail can return 404 when a message from a history record has since been
 * deleted or moved out of the mailbox. Treat only that case as unavailable;
 * authentication, rate-limit and transient API errors must still fail the sync
 * so its history cursor is not advanced.
 */
export async function fetchAvailableGmailMessages(ids, fetchMessage, parseMessage) {
  const items = [];
  const unavailableIds = [];

  for (const id of [...new Set(ids)]) {
    try {
      const message = await fetchMessage(id);
      const parsed = parseMessage(message);
      if (parsed) items.push({ message, parsed });
    } catch (error) {
      if (error?.status === 404) {
        unavailableIds.push(id);
        continue;
      }
      throw error;
    }
  }

  return { items, unavailableIds };
}
