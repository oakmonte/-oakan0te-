// Drafts survive leaving and re-opening a chat for the session, like every
// messenger. Not persisted: a half-typed message isn't worth a storage write.
// A module of its own so a page outside messages (the store themes "custom
// storefront" button) can start a draft without loading the chat thread.
const drafts = new Map<string, string>();

export function getDraft(chatId: string): string {
  return drafts.get(chatId) ?? "";
}

export function setDraft(chatId: string, value: string) {
  if (value) drafts.set(chatId, value);
  else drafts.delete(chatId);
}

/** Starts a chat's draft with `text`, unless the seller already typed one. */
export function seedDraft(chatId: string, text: string) {
  if (!drafts.get(chatId)?.trim()) drafts.set(chatId, text);
}
