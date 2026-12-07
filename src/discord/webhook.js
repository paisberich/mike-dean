/**
 * Delivers the real reply by editing the original deferred interaction response.
 *
 * Discord interactions get 15 minutes for the follow-up edit; the deferred
 * acknowledgement is sent by the HTTP handler immediately.
 */
import { messagePayload } from './responses.js';

/**
 * @param {object} options
 * @param {string} options.appId
 * @param {string} [options.apiBase]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {import('../logger.js').Logger} [options.logger]
 * @param {(ms: number) => Promise<void>} [options.sleep]
 * @param {number} [options.timeoutMs]
 */
export function createInteractionWebhook({
  appId,
  apiBase = 'https://discord.com/api/v10',
  fetchImpl = globalThis.fetch,
  logger,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  timeoutMs = 8000,
}) {
  if (typeof appId !== 'string' || !/^\d{17,20}$/.test(appId)) throw new Error('webhook requires a valid app id');

  return {
    /**
     * @param {object} input
     * @param {string} input.token interaction token (untrusted data, never logged)
     * @param {{ content?: string, embeds?: any[] }} input.message
     * @returns {Promise<boolean>} true when Discord accepted the edit
     */
    async editOriginal({ token, message }) {
      // Charset check also prevents path traversal through `..`.
      if (typeof token !== 'string' || !/^[A-Za-z0-9._-]{8,512}$/.test(token)) return false;
      const url = `${apiBase}/webhooks/${encodeURIComponent(appId)}/${encodeURIComponent(token)}/messages/@original`;
      const body = JSON.stringify(messagePayload(message));

      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          const response = await fetchImpl(url, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body,
            redirect: 'error',
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (response.ok) return true;
          const status = response.status;
          if (status < 500) {
            logger?.warn('discord.edit_rejected', { status });
            return false;
          }
          logger?.warn('discord.edit_retry', { status, attempt });
        } catch (error) {
          // Never log the fetch error message: it can contain the webhook URL
          // and therefore the interaction token.
          logger?.warn('discord.edit_failed', {
            attempt,
            code: error instanceof Error ? error.name : 'unknown',
          });
        }
        if (attempt === 1) await sleep(300);
      }
      return false;
    },
  };
}
