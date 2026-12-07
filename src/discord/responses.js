/**
 * Discord response construction with hard limits and mention neutralisation.
 *
 * Every reply is ephemeral unless a caller explicitly builds something else
 * (only the deferred acknowledgement is non-visible for a moment). All
 * `allowed_mentions` are disabled, and mention syntax is neutralised as
 * defence in depth.
 */
import { neutralizeMentions, truncate } from '../util/text.js';

export const EPHEMERAL_FLAG = 1 << 6;

export const LIMITS = Object.freeze({
  content: 2000,
  title: 256,
  description: 4096,
  fieldName: 256,
  fieldValue: 1024,
  fields: 25,
  footer: 2048,
  embedsPerMessage: 10,
  totalEmbedChars: 6000,
});

export const COLORS = Object.freeze({
  neutral: 0x5865f2,
  ok: 0x57f287,
  warn: 0xfee75c,
  danger: 0xed4245,
  simulated: 0x9b59b6,
});

/** @param {string} value @returns {number} code point length */
function charCount(value) {
  return Array.from(value).length;
}

/**
 * @param {any} input
 * @returns {any | null}
 */
function clampEmbed(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  /** @type {Record<string, any>} */
  const out = {};
  if (input.title != null) out.title = truncate(neutralizeMentions(String(input.title)), LIMITS.title);
  if (input.description != null) {
    out.description = truncate(neutralizeMentions(String(input.description)), LIMITS.description);
  }
  if (Number.isInteger(input.color)) out.color = input.color;
  if (Array.isArray(input.fields)) {
    const fields = [];
    for (const field of input.fields) {
      if (!field || typeof field !== 'object') continue;
      if (field.name == null || field.value == null) continue;
      fields.push({
        name: truncate(neutralizeMentions(String(field.name)), LIMITS.fieldName),
        value: truncate(neutralizeMentions(String(field.value)), LIMITS.fieldValue),
        inline: Boolean(field.inline),
      });
      if (fields.length >= LIMITS.fields) break;
    }
    if (fields.length > 0) out.fields = fields;
  }
  if (input.footer && typeof input.footer === 'object' && input.footer.text != null) {
    out.footer = { text: truncate(neutralizeMentions(String(input.footer.text)), LIMITS.footer) };
  }
  if (input.timestamp != null) {
    const date = new Date(input.timestamp);
    if (!Number.isNaN(date.getTime())) out.timestamp = date.toISOString();
  }
  return out;
}

/** @param {any} embed @returns {number} */
function embedCost(embed) {
  let total = 0;
  if (embed.title) total += charCount(embed.title);
  if (embed.description) total += charCount(embed.description);
  if (embed.footer?.text) total += charCount(embed.footer.text);
  for (const field of embed.fields ?? []) total += charCount(field.name) + charCount(field.value);
  return total;
}

/**
 * Clamp arbitrary embeds to Discord's documented limits, including the 6000
 * character total across a message.
 * @param {any} input
 * @returns {any[]}
 */
export function clampEmbeds(input) {
  if (!Array.isArray(input)) return [];
  const embeds = input.slice(0, LIMITS.embedsPerMessage).map(clampEmbed).filter(Boolean);
  let total = embeds.reduce((sum, embed) => sum + embedCost(embed), 0);

  for (const embed of embeds) {
    if (total <= LIMITS.totalEmbedChars) break;
    if (!embed.description) continue;
    const current = charCount(embed.description);
    const over = total - LIMITS.totalEmbedChars;
    const next = truncate(embed.description, Math.max(0, current - over - 1));
    total -= current - charCount(next);
    embed.description = next;
  }
  while (total > LIMITS.totalEmbedChars && embeds.length > 1) {
    const removed = embeds.pop();
    total -= embedCost(removed);
  }
  return embeds;
}

/**
 * Build a message payload safe to send or edit via the webhook.
 * @param {{ content?: string | null, embeds?: any[] }} [message]
 * @returns {{ content?: string, embeds?: any[], allowed_mentions: { parse: [] } }}
 */
export function messagePayload(message = {}) {
  /** @type {{ content?: string, embeds?: any[], allowed_mentions: { parse: [] } }} */
  const payload = { allowed_mentions: { parse: [] } };
  if (message.content != null) payload.content = truncate(neutralizeMentions(String(message.content)), LIMITS.content);
  const embeds = clampEmbeds(message.embeds);
  if (embeds.length > 0) payload.embeds = embeds;
  if (!payload.content && !payload.embeds) payload.content = 'Nessun dato disponibile.';
  return payload;
}

/** @param {string} content */
export function ephemeralContent(content) {
  return { type: 4, data: { ...messagePayload({ content }), flags: EPHEMERAL_FLAG } };
}

/** Immediate acknowledgement so the backend call can finish later via webhook. */
export function deferredEphemeral() {
  return { type: 5, data: { flags: EPHEMERAL_FLAG } };
}
