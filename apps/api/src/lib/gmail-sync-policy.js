export function shouldInitializeGmailHistoryCursor(historyId) {
  return typeof historyId !== "string" || historyId.trim().length === 0;
}
