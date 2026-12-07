/**
 * HTTP application: Discord interactions endpoint + health probe.
 *
 * Order of checks on /interactions (never reordered):
 *   1. bounded raw body read
 *   2. Ed25519 signature over the raw bytes + timestamp freshness
 *   3. JSON parse and envelope validation
 *   4. interaction id replay check
 *   5. PING / type handling
 *   6. guild + user authorization
 *   7. per-user rate limit
 *   8. command dispatch (deferred acknowledgement, real reply via webhook)
 */
import { COMMANDS } from './commands/index.js';
import { authorizeInteraction } from './discord/authorize.js';
import { parseInteractionData } from './discord/interaction-data.js';
import { RateLimiter } from './discord/ratelimit.js';
import { COLORS, deferredEphemeral, ephemeralContent, messagePayload } from './discord/responses.js';
import { SignatureVerifier } from './discord/verify.js';
import { TravisError, userMessageFor } from './travis/errors.js';
import { BodyTooLargeError, UserInputError } from './util/errors.js';
import { embed } from './util/format.js';
import { TtlCache } from './util/ttl-cache.js';

const GENERIC_REFUSAL = 'Non autorizzato.';
const UNKNOWN_COMMAND = 'Comando non riconosciuto.';
const INTERACTION_PING = 1;
const INTERACTION_COMMAND = 2;
const MAX_CACHED_RESPONSE_BYTES = 32 * 1024;
const INTERACTION_ID_RE = /^\d{1,25}$/;
const INTERACTION_TOKEN_RE = /^[A-Za-z0-9._-]{8,512}$/;

/** @param {unknown} value */
function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {number} maxBytes
 * @returns {Promise<Buffer>}
 */
async function readRawBody(req, maxBytes) {
  /** @type {Buffer[]} */
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw new BodyTooLargeError();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {unknown} payload
 */
function sendJson(res, status, payload) {
  if (res.writableEnded || res.destroyed) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}

/** @param {import('node:http').IncomingMessage} req @param {string} name */
function headerValue(req, name) {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/** @param {unknown} error */
function failureMessage(error) {
  const description = error instanceof UserInputError ? error.message : userMessageFor(error);
  return {
    embeds: [embed({
      title: 'Operazione non riuscita',
      description,
      color: COLORS.danger,
      footer: 'Dettagli solo nei log del servizio',
    })],
  };
}

/**
 * @param {object} options
 * @param {Readonly<any>} options.config
 * @param {import('./logger.js').Logger} options.logger
 * @param {any} options.travis
 * @param {{ editOriginal: (input: { token: string, message: any }) => Promise<boolean> }} options.webhook
 * @param {() => number} [options.clock]
 * @param {RateLimiter} [options.rateLimiter]
 */
export function createApp({ config, logger, travis, webhook, clock = () => Date.now(), rateLimiter }) {
  const verifier = new SignatureVerifier({
    publicKeyHex: config.discord.publicKey,
    clock,
    maxSkewMs: config.http.timestampSkewSeconds * 1000,
  });
  const dedupe = new TtlCache({
    ttlMs: config.http.dedupeTtlMs,
    maxEntries: config.http.dedupeMaxEntries,
    clock,
  });
  const limiter = rateLimiter ?? new RateLimiter({
    limit: config.rateLimit.limit,
    windowMs: config.rateLimit.windowMs,
    clock,
  });
  const botStartedAt = clock();
  /** @type {Set<Promise<void>>} */
  const inFlight = new Set();

  /** @param {string} interactionId */
  function commandDeps(interactionId) {
    return { travis, interactionId, now: clock, botStartedAt };
  }

  /**
   * @param {string} interactionId
   * @param {number} status
   * @param {any} payload
   */
  function remember(interactionId, status, payload) {
    try {
      if (Buffer.byteLength(JSON.stringify(payload)) > MAX_CACHED_RESPONSE_BYTES) return;
    } catch {
      return;
    }
    dedupe.set(interactionId, { status, payload });
  }

  /**
   * @param {object} input
   * @param {any} input.command
   * @param {{ name: string, subcommand: string | null }} input.parsed
   * @param {any} input.prepared
   * @param {any} input.interaction
   * @param {string} input.userId
   * @param {string} input.guildId
   */
  async function executeAndDeliver({ command, parsed, prepared, interaction, userId, guildId }) {
    const startedAt = clock();
    const name = command.definition.name;
    const subcommand = parsed.subcommand;
    let outcome = 'ok';
    let message;

    try {
      message = await command.execute(prepared, commandDeps(interaction.id));
    } catch (error) {
      if (error instanceof TravisError) {
        outcome = error.kind;
        logger.warn('command.backend_error', {
          command: name,
          subcommand,
          kind: error.kind,
          status: error.status,
          code: error.code,
        });
      } else {
        outcome = 'internal_error';
        logger.error('command.failed', { command: name, subcommand, err: error });
      }
      message = failureMessage(error);
    }

    logger.info('audit', {
      interactionId: interaction.id,
      userId,
      guildId,
      command: name,
      subcommand,
      outcome,
      durationMs: clock() - startedAt,
    });

    try {
      const delivered = await webhook.editOriginal({
        token: interaction.token,
        message: messagePayload(message),
      });
      if (!delivered) logger.warn('discord.delivery_failed', { command: name, subcommand });
    } catch (error) {
      logger.error('discord.delivery_failed', { command: name, subcommand, err: error });
    }
  }

  /** @param {Promise<void>} task */
  function track(task) {
    inFlight.add(task);
    task.catch(() => {}).finally(() => inFlight.delete(task));
  }

  async function handleInteraction(req, res) {
    /** @type {Buffer} */
    let rawBody;
    try {
      rawBody = await readRawBody(req, config.http.maxBodyBytes);
    } catch (error) {
      if (error instanceof BodyTooLargeError) {
        logger.warn('interaction.body_too_large', { limit: config.http.maxBodyBytes });
        sendJson(res, 413, { error: 'payload too large' });
        // Let the 413 flush before dropping the rest of the oversized body.
        res.once('finish', () => req.destroy());
        return;
      }
      throw error;
    }

    const verification = verifier.verify({
      signature: headerValue(req, 'x-signature-ed25519'),
      timestamp: headerValue(req, 'x-signature-timestamp'),
      rawBody,
    });
    if (!verification.ok) {
      logger.warn('interaction.signature_rejected', { reason: verification.reason });
      sendJson(res, 401, { error: 'invalid request signature' });
      return;
    }

    let payload;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      logger.warn('interaction.invalid_json');
      sendJson(res, 400, { error: 'invalid JSON body' });
      return;
    }
    if (!isObject(payload) || typeof payload.id !== 'string' || !INTERACTION_ID_RE.test(payload.id) || typeof payload.type !== 'number') {
      logger.warn('interaction.invalid_envelope');
      sendJson(res, 400, { error: 'invalid interaction envelope' });
      return;
    }
    // Defence in depth: a signed interaction must belong to this application.
    if (payload.application_id !== undefined && payload.application_id !== config.discord.appId) {
      logger.warn('interaction.wrong_application');
      sendJson(res, 401, { error: 'invalid application' });
      return;
    }

    const replay = dedupe.get(payload.id);
    if (replay) {
      logger.info('interaction.replay', { interactionId: payload.id });
      sendJson(res, replay.status, replay.payload);
      return;
    }

    if (payload.type === INTERACTION_PING) {
      const pong = { type: 1 };
      remember(payload.id, 200, pong);
      sendJson(res, 200, pong);
      return;
    }
    if (payload.type !== INTERACTION_COMMAND) {
      logger.warn('interaction.unsupported_type', { type: payload.type });
      sendJson(res, 400, { error: 'unsupported interaction type' });
      return;
    }
    // The token is only ever used as an encoded URL path segment.
    if (typeof payload.token !== 'string' || !INTERACTION_TOKEN_RE.test(payload.token)) {
      logger.warn('interaction.invalid_token');
      sendJson(res, 400, { error: 'invalid interaction token' });
      return;
    }

    const parsed = parseInteractionData(payload.data);
    const commandLabel = parsed ? (parsed.subcommand ? `${parsed.name} ${parsed.subcommand}` : parsed.name) : null;

    const authorization = authorizeInteraction({ interaction: payload, config });
    if (!authorization.ok) {
      logger.warn('audit', {
        interactionId: payload.id,
        userId: null,
        guildId: typeof payload.guild_id === 'string' ? payload.guild_id : null,
        command: commandLabel,
        outcome: 'refused_unauthorized',
        reason: authorization.reason,
      });
      const refusal = ephemeralContent(GENERIC_REFUSAL);
      remember(payload.id, 200, refusal);
      sendJson(res, 200, refusal);
      return;
    }

    const { userId, guildId } = authorization;
    const quota = limiter.consume(userId);
    if (!quota.allowed) {
      const seconds = Math.max(1, Math.ceil((quota.retryAfterMs ?? 1000) / 1000));
      logger.warn('audit', {
        interactionId: payload.id,
        userId,
        guildId,
        command: commandLabel,
        outcome: 'refused_rate_limited',
        retryAfterSeconds: seconds,
      });
      const limited = ephemeralContent(`Troppe richieste. Riprova tra ${seconds} s.`);
      remember(payload.id, 200, limited);
      sendJson(res, 200, limited);
      return;
    }

    const command = parsed ? COMMANDS.get(parsed.name) : undefined;
    if (!parsed || !command) {
      logger.warn('audit', {
        interactionId: payload.id,
        userId,
        guildId,
        command: commandLabel,
        outcome: 'unknown_command',
      });
      const unknown = ephemeralContent(UNKNOWN_COMMAND);
      remember(payload.id, 200, unknown);
      sendJson(res, 200, unknown);
      return;
    }

    let prepared;
    try {
      prepared = command.prepare(parsed);
    } catch (error) {
      if (error instanceof UserInputError) {
        logger.info('audit', {
          interactionId: payload.id,
          userId,
          guildId,
          command: commandLabel,
          outcome: 'invalid_input',
        });
        const invalid = ephemeralContent(error.message);
        remember(payload.id, 200, invalid);
        sendJson(res, 200, invalid);
        return;
      }
      logger.error('command.prepare_failed', { command: command.definition.name, err: error });
      const failed = ephemeralContent('Errore interno. Riprova tra poco.');
      remember(payload.id, 200, failed);
      sendJson(res, 200, failed);
      return;
    }

    // Backend calls are deferred: acknowledge now, deliver via the webhook.
    const acknowledgement = deferredEphemeral();
    remember(payload.id, 200, acknowledgement);
    sendJson(res, 200, acknowledgement);

    track(executeAndDeliver({
      command,
      parsed,
      prepared,
      interaction: payload,
      userId,
      guildId,
    }));
  }

  /** @type {import('node:http').RequestListener} */
  function handler(req, res) {
    let pathname;
    try {
      pathname = new URL(req.url ?? '/', 'http://localhost').pathname.replace(/\/+$/, '') || '/';
    } catch {
      sendJson(res, 400, { error: 'bad request' });
      return;
    }

    if (pathname === '/healthz') {
      if (req.method !== 'GET') {
        sendJson(res, 405, { error: 'method not allowed' });
        return;
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    if (pathname === '/interactions') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'method not allowed' });
        return;
      }
      void handleInteraction(req, res).catch((error) => {
        if (req.destroyed || res.destroyed) {
          logger.debug('interaction.aborted');
          return;
        }
        logger.error('interaction.unhandled', { err: error });
        sendJson(res, 500, { error: 'internal error' });
      });
      return;
    }

    sendJson(res, 404, { error: 'not found' });
  }

  /** Resolves when every in-flight command delivery has settled. */
  async function idle() {
    while (inFlight.size > 0) {
      await Promise.allSettled([...inFlight]);
    }
  }

  return { handler, idle };
}
