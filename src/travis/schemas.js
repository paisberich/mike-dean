/**
 * Hand-written schema helpers for the TRAVIS Discord API.
 *
 * Philosophy: never trust a payload shape. Known fields are normalised,
 * unknown ones ignored, missing optional fields become null so the command can
 * render "dato non disponibile". Only a payload that is not even an object (or
 * not a list where a list is required) raises bad_response.
 */
import { sanitizeUntrustedText } from '../util/text.js';
import { ErrorKind, TravisError } from './errors.js';

const MAX_TEXT = 512;

/** @param {unknown} value */
export function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Every backend string passes through untrusted-text sanitisation here, so
 * commands can safely place the result in an embed.
 * @param {unknown} value @param {number} [max]
 */
export function text(value, max = MAX_TEXT) {
  if (typeof value !== 'string') return null;
  const trimmed = sanitizeUntrustedText(value).trim();
  if (trimmed === '') return null;
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

/** @param {unknown} value */
export function number(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/** @param {unknown} value */
export function integer(value) {
  const parsed = number(value);
  return parsed !== null && Number.isInteger(parsed) ? parsed : null;
}

/** @param {unknown} value */
export function boolean(value) {
  return typeof value === 'boolean' ? value : null;
}

/** @param {unknown} value */
export function isoDate(value) {
  const raw = text(value, 64);
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** @param {unknown} value */
function httpsUrl(value) {
  const raw = text(value, 300);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * @param {unknown} value
 * @param {string} what
 * @returns {Record<string, any>}
 */
function requireObject(value, what) {
  if (!isObject(value)) {
    throw new TravisError(ErrorKind.BAD_RESPONSE, `${what}: expected a JSON object`);
  }
  return value;
}

/**
 * @param {unknown} value
 * @param {string} what
 * @returns {any[]}
 */
function requireList(value, what) {
  if (Array.isArray(value)) return value;
  if (isObject(value)) {
    for (const key of ['items', 'wallets', 'alerts', 'requests', 'jobs']) {
      if (Array.isArray(value[key])) return value[key];
    }
  }
  throw new TravisError(ErrorKind.BAD_RESPONSE, `${what}: expected a JSON list`);
}

/** @param {unknown} value @param {string | null} fallback */
function firstText(value, fallback = null) {
  return text(value) ?? fallback;
}

/** @param {unknown} value */
function parseApproval(value) {
  if (!isObject(value)) {
    return { required: null, channel: null };
  }
  return {
    required: boolean(value.required),
    channel: text(value.channel, 40),
  };
}

/** @param {any} value */
function parseWalletItem(value) {
  const wallet = isObject(value) ? value : {};
  return {
    address: text(wallet.address, 64),
    label: text(wallet.label, 80),
    state: text(wallet.state ?? wallet.status, 40),
    paperEquitySol: number(wallet.paperEquitySol ?? wallet.equitySol ?? wallet.equity),
    weight: number(wallet.weight),
    lastActivityAt: isoDate(wallet.lastActivityAt ?? wallet.updatedAt),
    pendingRequests: integer(wallet.pendingRequests),
  };
}

/**
 * @param {unknown} value
 * @param {string} what
 * @returns {Record<string, any>}
 */
function unwrap(value, what, wrapperKeys = ['wallet', 'data']) {
  const object = requireObject(value, what);
  for (const key of wrapperKeys) {
    if (isObject(object[key])) return object[key];
  }
  return object;
}

/** @param {unknown} value */
export function parseSystemStatus(value) {
  const object = requireObject(value, 'system status');
  const scheduler = isObject(object.scheduler)
    ? {
        enabled: boolean(object.scheduler.enabled),
        nextRunAt: isoDate(object.scheduler.nextRunAt),
        lastRunAt: isoDate(object.scheduler.lastRunAt),
      }
    : null;
  return {
    state: firstText(object.state, text(object.status)),
    mode: text(object.mode, 40),
    paperOnly: boolean(object.paperOnly),
    version: text(object.version, 40),
    uptimeSeconds: number(object.uptimeSeconds),
    updatedAt: isoDate(object.updatedAt),
    scheduler,
  };
}

/** @param {unknown} value */
export function parseScheduler(value) {
  const object = requireObject(value, 'scheduler');
  const jobs = Array.isArray(object.jobs)
    ? object.jobs.filter(isObject).slice(0, 20).map((job) => ({
        name: text(job.name, 80),
        enabled: boolean(job.enabled),
        nextRunAt: isoDate(job.nextRunAt),
        lastRunAt: isoDate(job.lastRunAt),
        lastResult: text(job.lastResult, 80),
      }))
    : [];
  return {
    enabled: boolean(object.enabled),
    nextRunAt: isoDate(object.nextRunAt),
    lastRunAt: isoDate(object.lastRunAt),
    lastResult: text(object.lastResult, 80),
    jobs,
  };
}

/** @param {unknown} value */
export function parsePaperSummary(value) {
  const object = requireObject(value, 'paper summary');
  const pnl = isObject(object.pnl) ? object.pnl : {};
  return {
    simulated: boolean(object.simulated),
    equitySol: number(object.equitySol ?? object.equity),
    cashSol: number(object.cashSol),
    realizedSol: number(pnl.realizedSol ?? object.realizedSol),
    unrealizedSol: number(pnl.unrealizedSol ?? object.unrealizedSol),
    openPositions: integer(object.openPositions),
    closedTrades: integer(object.closedTrades),
    winRate: number(object.winRate),
    maxDrawdownPct: number(object.maxDrawdownPct),
    updatedAt: isoDate(object.updatedAt),
  };
}

/** @param {unknown} value */
export function parseAlerts(value) {
  const list = requireList(value, 'alerts');
  const items = list.filter(isObject).slice(0, 45).map((alert) => ({
    id: text(alert.id, 80),
    severity: text(alert.severity, 20),
    message: text(alert.message ?? alert.text ?? alert.title, 1000),
    code: text(alert.code, 80),
    createdAt: isoDate(alert.createdAt ?? alert.at),
  }));
  return { items };
}

/** @param {unknown} value */
export function parseReport(value) {
  const object = requireObject(value, 'report');
  return {
    generatedAt: isoDate(object.generatedAt),
    period: text(object.period, 40),
    summary: text(object.summary, 1500),
    url: httpsUrl(object.url),
  };
}

/** @param {unknown} value */
export function parseWallet(value) {
  return parseWalletItem(unwrap(value, 'wallet'));
}

/** @param {unknown} value */
export function parseWallets(value) {
  const list = requireList(value, 'wallets');
  const items = list.filter(isObject).slice(0, 30).map(parseWalletItem);
  const total = isObject(value) ? integer(value.total) : null;
  return { total: total ?? items.length, items };
}

/** @param {unknown} value */
export function parseWalletStatus(value) {
  const object = unwrap(value, 'wallet status', ['wallet', 'data']);
  const requests = Array.isArray(object.pendingRequests)
    ? object.pendingRequests.slice(0, 20).map((request) => {
        if (typeof request === 'string') return { type: text(request, 40), requestedAt: null, status: null };
        const entry = isObject(request) ? request : {};
        return {
          type: text(entry.type ?? entry.kind, 40),
          requestedAt: isoDate(entry.requestedAt ?? entry.createdAt),
          status: text(entry.status, 40),
        };
      })
    : [];
  return {
    address: text(object.address, 64),
    state: firstText(object.state, text(object.status, 40)),
    healthy: boolean(object.healthy),
    lastCheckAt: isoDate(object.lastCheckAt ?? object.checkedAt),
    pendingRequests: requests,
  };
}

/** @param {unknown} value */
export function parseLeaderboard(value) {
  const list = requireList(value, 'leaderboard');
  const items = list.filter(isObject).slice(0, 30).map((entry, index) => ({
    rank: integer(entry.rank) ?? index + 1,
    address: text(entry.address, 64),
    label: text(entry.label, 80),
    score: number(entry.score),
    pnlSol: number(entry.pnlSol ?? entry.pnl),
  }));
  return {
    window: isObject(value) ? text(value.window, 40) : null,
    items,
  };
}

/** @param {unknown} value */
export function parseControlResponse(value) {
  const object = requireObject(value, 'control response');
  const rawStatus = text(object.status, 40);
  const status = rawStatus ? rawStatus.toLowerCase() : null;
  const approval = parseApproval(object.approval);
  return {
    requestId: text(object.requestId ?? object.id, 80),
    status,
    state: text(object.state, 40),
    approvalRequired: approval.required ?? boolean(object.approvalRequired),
    approvalChannel: approval.channel ?? text(object.approvalChannel, 40),
    message: text(object.message, 400),
    createdAt: isoDate(object.createdAt),
  };
}
