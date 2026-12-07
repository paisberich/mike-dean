/**
 * Text helpers shared by the Discord layer and the backend schema layer.
 *
 * Untrusted text (anything originating from a backend payload) passes through
 * `sanitizeUntrustedText` at the schema boundary, so no command has to
 * remember to do it.
 */

/**
 * @param {unknown} value
 * @param {number} max code points
 * @returns {string}
 */
export function truncate(value, max) {
  if (typeof value !== 'string') return '';
  const points = Array.from(value);
  if (points.length <= max) return value;
  if (max <= 0) return '';
  return `${points.slice(0, max - 1).join('')}…`;
}

/**
 * Neutralise Discord mention syntax.
 * `allowed_mentions: { parse: [] }` is the primary control; this is belt and braces.
 * @param {string} value
 * @returns {string}
 */
export function neutralizeMentions(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/<@[!&]?\d+>/g, '@utente')
    .replace(/@(everyone|here)/gi, (match) => `@\u200b${match.slice(1)}`);
}

/**
 * Sanitise text that came from an untrusted source (a backend response):
 * - neutralise mentions;
 * - break Discord masked-link syntax `[text](url)` so backend content cannot
 *   render a disguised phishing link inside the bot's message;
 * - replace backticks so content cannot open a code block and swallow the rest
 *   of the embed.
 * @param {string} value
 * @returns {string}
 */
export function sanitizeUntrustedText(value) {
  return neutralizeMentions(value)
    .replace(/\]\(/g, '] (')
    .replace(/`/g, "'");
}
