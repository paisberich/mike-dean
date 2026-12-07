import { createServer } from 'node:http';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { createInteractionWebhook } from '../../src/discord/webhook.js';
import { createLogger } from '../../src/logger.js';
import { createTravisClient } from '../../src/travis/client.js';
import { startMockBackend, startMockDiscord } from './mock-backend.js';
import { createDiscordSigner, nextInteractionId } from './sign.js';

export const APP_ID = '123456789012345678';
export const GUILD_ID = '987654321098765432';
export const OTHER_GUILD_ID = '999999999999999999';
export const USER_ID = '111111111111111111';
export const OTHER_USER_ID = '222222222222222222';
export const INTERACTION_TOKEN = 'interaction-token-abc123';

/**
 * @param {object} [options]
 * @param {Record<string, any>} [options.backend]
 * @param {Record<string, string>} [options.env]
 * @param {Record<string, any>} [options.clientOptions]
 * @param {any} [options.rateLimiter]
 */
export async function startHarness({ backend = {}, env = {}, clientOptions = {}, rateLimiter } = {}) {
  const signer = createDiscordSigner();
  const impostor = createDiscordSigner();
  const api = await startMockBackend(backend);
  const discord = await startMockDiscord();

  const config = loadConfig({
    DISCORD_APP_ID: APP_ID,
    DISCORD_PUBLIC_KEY: signer.publicKeyHex,
    DISCORD_GUILD_ID: GUILD_ID,
    DISCORD_ALLOWED_USER_IDS: USER_ID,
    TRYN_API_URL: api.url,
    TRYN_DISCORD_API_TOKEN: 'test-backend-token-0123456789',
    DISCORD_API_BASE: discord.url,
    PORT: '3000',
    LOG_LEVEL: 'debug',
    ...env,
  });

  /** @type {string[]} */
  const logs = [];
  const logger = createLogger({
    level: 'debug',
    secrets: [config.travis.token, config.discord.botToken].filter(Boolean),
    sink: (line) => logs.push(line),
  });

  const travis = createTravisClient({
    baseUrl: config.travis.baseUrl,
    token: config.travis.token,
    logger,
    timeoutMs: 300,
    maxResponseBytes: 4096,
    sleep: async () => {},
    ...clientOptions,
  });

  const webhook = createInteractionWebhook({
    appId: config.discord.appId,
    apiBase: config.discord.apiBase,
    logger,
  });

  const app = createApp({ config, logger, travis, webhook, rateLimiter });
  const server = createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;

  return {
    app,
    config,
    logs,
    logger,
    signer,
    impostor,
    backend: api,
    discord,
    port,
    url: `http://127.0.0.1:${port}`,
    async close() {
      await app.idle();
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections?.();
      await closed;
      await api.close();
      await discord.close();
    },
  };
}

/**
 * @param {any} harness
 * @param {string} rawBody
 * @param {{ signature?: string | null, timestamp?: string | null, signer?: any }} [options]
 */
export async function postRawInteraction(harness, rawBody, options = {}) {
  const timestamp = options.timestamp === undefined
    ? String(Math.floor(Date.now() / 1000))
    : options.timestamp;
  let signature;
  if (options.signature !== undefined) {
    signature = options.signature;
  } else if (timestamp === null) {
    signature = null;
  } else {
    signature = (options.signer ?? harness.signer).sign(rawBody, timestamp);
  }

  /** @type {Record<string, string>} */
  const headers = {
    'content-type': 'application/json',
    'user-agent': 'Discord-Interactions/1.0',
  };
  if (signature !== null) headers['x-signature-ed25519'] = signature;
  if (timestamp !== null) headers['x-signature-timestamp'] = timestamp;

  const response = await fetch(`${harness.url}/interactions`, {
    method: 'POST',
    headers,
    body: rawBody,
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, text };
}

/**
 * @param {any} harness
 * @param {Record<string, any>} payload
 * @param {object} [options]
 */
export function postInteraction(harness, payload, options = {}) {
  return postRawInteraction(harness, JSON.stringify(payload), options);
}

/**
 * @param {object} [input]
 * @param {string} [input.id]
 * @param {number} [input.type]
 * @param {string} [input.name]
 * @param {string | null} [input.subcommand]
 * @param {Record<string, string | number | boolean>} [input.options]
 * @param {string} [input.userId]
 * @param {string | null} [input.guildId]
 * @param {string} [input.token]
 */
export function interactionPayload({
  id = nextInteractionId(),
  type = 2,
  name = 'status',
  subcommand = null,
  options = {},
  userId = USER_ID,
  guildId = GUILD_ID,
  token = INTERACTION_TOKEN,
} = {}) {
  /** @type {Record<string, any>} */
  const payload = {
    id,
    application_id: APP_ID,
    type,
    token,
    channel_id: '333333333333333333',
    member: { user: { id: userId, username: 'tester' }, roles: [] },
  };
  if (guildId) payload.guild_id = guildId;

  if (type === 2) {
    /** @type {Record<string, any>} */
    const data = { id: 'command-id', name, type: 1 };
    const optionEntries = Object.entries(options).map(([optionName, value]) => ({
      name: optionName,
      type: typeof value === 'number' ? 4 : 3,
      value,
    }));
    if (subcommand) {
      data.options = [{ type: 1, name: subcommand, options: optionEntries }];
    } else if (optionEntries.length > 0) {
      data.options = optionEntries;
    }
    payload.data = data;
  }
  return payload;
}

/**
 * Sends a command, asserts the deferred acknowledgement, waits for delivery
 * and returns the webhook edit (the real reply).
 * @param {any} harness
 * @param {object} command
 */
export async function runCommand(harness, command = {}) {
  const payload = interactionPayload(command);
  const response = await postInteraction(harness, payload);
  if (response.status !== 200 || response.json?.type !== 5) {
    throw new Error(`expected a deferred response, got ${response.status} ${response.text}`);
  }
  await harness.app.idle();
  const edit = harness.discord.edits.at(-1);
  if (!edit) throw new Error('no webhook edit was delivered');
  return { payload, response, edit };
}
