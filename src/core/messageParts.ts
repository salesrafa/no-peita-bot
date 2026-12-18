/**
 * Pure helpers for replies that come in several messages ("stories", e.g.
 * /retro). Apps Script separates the messages with MESSAGE_BREAK
 * (apps-script/core/format.js) — keep the two in sync.
 */
export const MESSAGE_BREAK = '[[next-message]]';

/** Splits a backend reply into the messages to send, in order. */
export function splitReply(text: string): string[] {
  if (!text.includes(MESSAGE_BREAK)) return [text];
  return text
    .split(MESSAGE_BREAK)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/**
 * How long to show "digitando…" before a message: longer messages take a bit
 * longer, within bounds, so a story feels typed without dragging on.
 */
export function typingDelayMs(text: string): number {
  return Math.min(3500, 1200 + text.length * 8);
}
