/**
 * TRAVIS Discord API client.
 *
 * Safety properties:
 * - the base origin is fixed from configuration and never derived from input;
 * - only this module's route table builds paths, and wallet addresses are
 *   validated (base58, 32 bytes) and percent-encoded before interpolation;
 * - redirects are refused so a malicious backend cannot bounce the bearer
 *   token to another host;
 * - responses are size capped and must be JSON;
 * - GET retries at most twice; POST retries at most once and only when no HTTP
 *   response was received, always with the same Idempotency-Key.
 */
import { createHash } from 'node:crypto';
import { isValidSolanaAddress } from '../util/solana.js';
import { ErrorKind, TravisError } from './errors.js';
import {
  parseAlerts,
  parseControlResponse,
  parseLeaderboard,
  parsePaperSummary,
  parseReport,
  parseScheduler,
  parseSystemStatus,
  parseWallet,
  parseWalletStatus,
  parseWallets,
} from './schemas.js';

export const API_PREFIX = '/api/discord/v1';
export const USER_AGENT = 'mike-dean/1.0';
const RETRY_BASE_MS = 250;
const RETRY_MAX_MS = 2000;

export const ROUTES = Object.freeze({
  wallets: () => '/wallets',
  wallet: (address) => `/wallets/${encodeURIComponent(address)}`,
  walletStatus: (address) => `/wallets/${encodeURIComponent(address)}/status`,
  leaderboard: () => '/leaderboard',
  systemStatus: () => '/system/status',
  scheduler: () => '/scheduler',
  paperSummary: () => '/paper/summary',
  alerts: () => '/alerts',
  report: () => '/report',
  pauseRequest: () => '/controls/pause-requests',
  stopRequest: () => '/controls/stop-requests',
  resumeRequest: () => '/controls/resume-requests',
  walletPropose: (address) => `/wallets/${encodeURIComponent(address)}/propose-requests`,
  walletPause: (address) => `/wallets/${encodeURIComponent(address)}/pause-requests`,
  walletRetire: (address) => `/wallets/${encodeURIComponent(address)}/retire-requests`,
});

/**
 * Deterministic idempotency key: stable for retries of the same interaction on
 * the same endpoint, distinct across interactions and endpoints.
 * @param {string} interactionId
 * @param {string} method
 * @param {string} path
 * @returns {string}
 */
export function idempotencyKey(interactionId, method, path) {
  return `md1-${createHash('sha256').update(`${interactionId}\n${method}\n${path}`).digest('hex')}`;
}

/** @param {string} header @returns {number | null} */
function retryAfterMs(header) {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, RETRY_MAX_MS);
  const date = new Date(header);
  if (!Number.isNaN(date.getTime())) return Math.min(Math.max(0, date.getTime() - Date.now()), RETRY_MAX_MS);
  return null;
}

/**
 * @param {object} options
 * @param {string} options.baseUrl validated https (or loopback) origin, optionally with a path prefix
 * @param {string} options.token
 * @param {import('../logger.js').Logger} [options.logger]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {number} [options.timeoutMs]
 * @param {number} [options.maxResponseBytes]
 * @param {number} [options.maxRetriesGet]
 * @param {number} [options.maxRetriesPost]
 * @param {(ms: number) => Promise<void>} [options.sleep]
 */
export function createTravisClient({
  baseUrl,
  token,
  logger,
  fetchImpl = globalThis.fetch,
  timeoutMs = 5000,
  maxResponseBytes = 256 * 1024,
  maxRetriesGet = 2,
  maxRetriesPost = 1,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  if (typeof baseUrl !== 'string' || baseUrl === '') throw new Error('createTravisClient requires baseUrl');
  if (typeof token !== 'string' || token.length < 16) throw new Error('createTravisClient requires a token');
  const base = new URL(baseUrl);
  const apiOrigin = base.origin;
  const apiPrefix = `${base.pathname.replace(/\/+$/, '')}${API_PREFIX}`;

  /** @param {string} path */
  function resolveUrl(path) {
    if (typeof path !== 'string' || !path.startsWith('/') || path.includes('..') || /[?#]/.test(path)) {
      throw new TravisError(ErrorKind.VALIDATION, 'invalid backend path');
    }
    const url = new URL(`${apiOrigin}${apiPrefix}${path}`);
    // Defence in depth: the final URL can never leave the configured origin.
    if (url.origin !== apiOrigin) throw new TravisError(ErrorKind.VALIDATION, 'backend path escaped origin');
    return url;
  }

  /** @param {string} address */
  function checkedAddress(address) {
    if (!isValidSolanaAddress(address)) throw new TravisError(ErrorKind.VALIDATION, 'invalid solana address');
    return address;
  }

  /**
   * @param {Response} response
   * @returns {Promise<string>}
   */
  async function readLimited(response) {
    const contentType = response.headers.get('content-type') ?? '';
    if (!/application\/(?:[\w.+-]+\+)?json/i.test(contentType)) {
      await response.body?.cancel().catch(() => {});
      throw new TravisError(ErrorKind.BAD_RESPONSE, 'backend returned a non-JSON content type', { code: 'content_type' });
    }
    if (!response.body) throw new TravisError(ErrorKind.BAD_RESPONSE, 'backend returned an empty body', { code: 'empty' });
    const reader = response.body.getReader();
    /** @type {Buffer[]} */
    const chunks = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxResponseBytes) {
          await reader.cancel().catch(() => {});
          throw new TravisError(ErrorKind.BAD_RESPONSE, 'backend response exceeded the size cap', { code: 'oversized' });
        }
        chunks.push(Buffer.from(value));
      }
    } catch (error) {
      if (error instanceof TravisError) throw error;
      throw new TravisError(ErrorKind.BAD_RESPONSE, 'backend response could not be read', { code: 'stream' });
    }
    if (total === 0) throw new TravisError(ErrorKind.BAD_RESPONSE, 'backend returned an empty body', { code: 'empty' });
    return Buffer.concat(chunks).toString('utf8');
  }

  /**
   * One HTTP attempt, mapped to normalised data or a classified error.
   * @param {{ method: 'GET' | 'POST', path: string, parse: (json: unknown) => any, interactionId: string }} request
   */
  async function attempt({ method, path, parse, interactionId }) {
    const url = resolveUrl(path);
    /** @type {Record<string, string>} */
    const headers = {
      accept: 'application/json',
      'user-agent': USER_AGENT,
      authorization: `Bearer ${token}`,
    };
    let body;
    if (method === 'POST') {
      headers['content-type'] = 'application/json';
      headers['idempotency-key'] = idempotencyKey(interactionId, method, path);
      body = JSON.stringify({ source: 'discord-bot' });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchImpl(url, { method, headers, body, signal: controller.signal, redirect: 'error' });
    } catch (error) {
      const timedOut = controller.signal.aborted;
      throw new TravisError(ErrorKind.BACKEND_DOWN, 'backend request failed', {
        code: timedOut ? 'timeout' : 'network',
      });
    } finally {
      clearTimeout(timer);
    }

    const status = response.status;
    if (status === 401) {
      await response.body?.cancel().catch(() => {});
      throw new TravisError(ErrorKind.UNAUTHORIZED, 'backend rejected the bot credentials', { status });
    }
    if (status === 403) {
      await response.body?.cancel().catch(() => {});
      throw new TravisError(ErrorKind.FORBIDDEN, 'backend refused the operation', { status });
    }
    if (status === 404) {
      await response.body?.cancel().catch(() => {});
      throw new TravisError(ErrorKind.NOT_FOUND, 'backend resource not found', { status });
    }
    if (status === 400 || status === 409 || status === 422) {
      await response.body?.cancel().catch(() => {});
      throw new TravisError(ErrorKind.VALIDATION, 'backend rejected the request payload', { status });
    }
    if (status === 429) {
      const wait = retryAfterMs(response.headers.get('retry-after'));
      await response.body?.cancel().catch(() => {});
      throw new TravisError(ErrorKind.RATE_LIMITED, 'backend rate limit', { status, retryAfterMs: wait });
    }
    if (status < 200 || status >= 300) {
      await response.body?.cancel().catch(() => {});
      throw new TravisError(ErrorKind.SERVER_ERROR, 'backend returned an error status', { status });
    }

    const raw = await readLimited(response);
    let json;
    try {
      json = JSON.parse(raw);
    } catch {
      throw new TravisError(ErrorKind.BAD_RESPONSE, 'backend returned malformed JSON', { status, code: 'malformed_json' });
    }
    return { status, data: parse(json) };
  }

  /**
   * @param {'GET' | 'POST'} method
   * @param {string} path
   * @param {(json: unknown) => any} parse
   * @param {{ interactionId: string }} context
   */
  async function request(method, path, parse, context) {
    if (!context || typeof context.interactionId !== 'string' || context.interactionId === '') {
      throw new Error('TRAVIS client calls require an interactionId');
    }
    const maxAttempts = (method === 'GET' ? maxRetriesGet : maxRetriesPost) + 1;
    let lastError = null;

    for (let attemptNumber = 1; attemptNumber <= maxAttempts; attemptNumber += 1) {
      try {
        const result = await attempt({ method, path, parse, interactionId: context.interactionId });
        logger?.debug('travis.request', {
          method,
          path,
          status: result.status,
          attempt: attemptNumber,
        });
        return result.data;
      } catch (error) {
        const classified = error instanceof TravisError
          ? error
          : new TravisError(ErrorKind.BAD_RESPONSE, 'unexpected backend client error');
        lastError = classified;
        const retryable = method === 'GET'
          ? classified.kind === ErrorKind.BACKEND_DOWN
            || classified.kind === ErrorKind.SERVER_ERROR
            || classified.kind === ErrorKind.RATE_LIMITED
          : classified.kind === ErrorKind.BACKEND_DOWN;

        if (!retryable || attemptNumber === maxAttempts) {
          logger?.warn('travis.request_failed', {
            method,
            path,
            kind: classified.kind,
            status: classified.status,
            attempt: attemptNumber,
          });
          throw classified;
        }

        logger?.warn('travis.retry', {
          method,
          path,
          kind: classified.kind,
          status: classified.status,
          attempt: attemptNumber,
        });
        const wait = classified.retryAfterMs
          ?? Math.min(RETRY_BASE_MS * 2 ** (attemptNumber - 1), RETRY_MAX_MS);
        await sleep(wait);
      }
    }
    throw lastError ?? new TravisError(ErrorKind.BACKEND_DOWN, 'backend request failed');
  }

  return Object.freeze({
    /** @param {{ interactionId: string }} ctx */
    getSystemStatus(ctx) {
      return request('GET', ROUTES.systemStatus(), parseSystemStatus, ctx);
    },
    /** @param {{ interactionId: string }} ctx */
    getScheduler(ctx) {
      return request('GET', ROUTES.scheduler(), parseScheduler, ctx);
    },
    /** @param {{ interactionId: string }} ctx */
    getPaperSummary(ctx) {
      return request('GET', ROUTES.paperSummary(), parsePaperSummary, ctx);
    },
    /** @param {{ interactionId: string }} ctx */
    getAlerts(ctx) {
      return request('GET', ROUTES.alerts(), parseAlerts, ctx);
    },
    /** @param {{ interactionId: string }} ctx */
    getReport(ctx) {
      return request('GET', ROUTES.report(), parseReport, ctx);
    },
    /** @param {{ interactionId: string }} ctx */
    getWallets(ctx) {
      return request('GET', ROUTES.wallets(), parseWallets, ctx);
    },
    /** @param {{ interactionId: string }} ctx @param {string} address */
    getWallet(ctx, address) {
      return request('GET', ROUTES.wallet(checkedAddress(address)), parseWallet, ctx);
    },
    /** @param {{ interactionId: string }} ctx @param {string} address */
    getWalletStatus(ctx, address) {
      return request('GET', ROUTES.walletStatus(checkedAddress(address)), parseWalletStatus, ctx);
    },
    /** @param {{ interactionId: string }} ctx */
    getLeaderboard(ctx) {
      return request('GET', ROUTES.leaderboard(), parseLeaderboard, ctx);
    },
    /** @param {{ interactionId: string }} ctx */
    requestPause(ctx) {
      return request('POST', ROUTES.pauseRequest(), parseControlResponse, ctx);
    },
    /** @param {{ interactionId: string }} ctx */
    requestStop(ctx) {
      return request('POST', ROUTES.stopRequest(), parseControlResponse, ctx);
    },
    /** @param {{ interactionId: string }} ctx */
    requestResume(ctx) {
      return request('POST', ROUTES.resumeRequest(), parseControlResponse, ctx);
    },
    /** @param {{ interactionId: string }} ctx @param {string} address */
    proposeWallet(ctx, address) {
      return request('POST', ROUTES.walletPropose(checkedAddress(address)), parseControlResponse, ctx);
    },
    /** @param {{ interactionId: string }} ctx @param {string} address */
    requestWalletPause(ctx, address) {
      return request('POST', ROUTES.walletPause(checkedAddress(address)), parseControlResponse, ctx);
    },
    /** @param {{ interactionId: string }} ctx @param {string} address */
    requestWalletRetire(ctx, address) {
      return request('POST', ROUTES.walletRetire(checkedAddress(address)), parseControlResponse, ctx);
    },
  });
}
