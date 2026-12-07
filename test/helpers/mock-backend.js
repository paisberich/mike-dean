/**
 * In-process mocks used by the test suite.
 *
 * The TRAVIS mock implements the documented contract and can be told to fail
 * in every way the bot must classify: timeout, 401, 404, 429, 500, malformed
 * JSON, oversized body, redirect and non-JSON content type.
 */
import { createServer } from 'node:http';

export const API_PREFIX = '/api/discord/v1';

export const WALLET_A = 'So11111111111111111111111111111111111111112';
export const WALLET_B = '11111111111111111111111111111111';

const P = (suffix) => `${API_PREFIX}${suffix}`;

export const PATHS = Object.freeze({
  systemStatus: P('/system/status'),
  scheduler: P('/scheduler'),
  paperSummary: P('/paper/summary'),
  alerts: P('/alerts'),
  report: P('/report'),
  wallets: P('/wallets'),
  leaderboard: P('/leaderboard'),
  walletA: P(`/wallets/${WALLET_A}`),
  walletAStatus: P(`/wallets/${WALLET_A}/status`),
  walletAPropose: P(`/wallets/${WALLET_A}/propose-requests`),
  walletAPause: P(`/wallets/${WALLET_A}/pause-requests`),
  walletARetire: P(`/wallets/${WALLET_A}/retire-requests`),
  pause: P('/controls/pause-requests'),
  stop: P('/controls/stop-requests'),
  resume: P('/controls/resume-requests'),
});

const SYSTEM_STATUS = {
  state: 'running',
  mode: 'paper',
  paperOnly: true,
  version: '0.9.0-test',
  uptimeSeconds: 7325,
  updatedAt: '2026-12-07T10:00:00.000Z',
  scheduler: {
    enabled: true,
    nextRunAt: '2026-12-07T10:05:00.000Z',
    lastRunAt: '2026-12-07T10:00:00.000Z',
  },
};

const SCHEDULER = {
  enabled: true,
  nextRunAt: '2026-12-07T10:05:00.000Z',
  lastRunAt: '2026-12-07T10:00:00.000Z',
  lastResult: 'ok',
  jobs: [
    { name: 'scan', enabled: true, nextRunAt: '2026-12-07T10:05:00.000Z', lastResult: 'ok' },
    { name: 'report', enabled: false, nextRunAt: null, lastResult: 'skipped' },
  ],
};

const PAPER_SUMMARY = {
  simulated: true,
  equitySol: 10.5,
  cashSol: 4.25,
  pnl: { realizedSol: 1.2, unrealizedSol: -0.35 },
  openPositions: 2,
  closedTrades: 40,
  winRate: 0.55,
  maxDrawdownPct: 12.4,
  updatedAt: '2026-12-07T09:59:00.000Z',
};

const ALERTS = {
  items: [
    { id: 'a1', severity: 'warning', message: 'Scheduler in ritardo', createdAt: '2026-12-07T09:50:00.000Z' },
    { id: 'a2', severity: 'info', message: 'Report generato', createdAt: '2026-12-07T09:00:00.000Z' },
  ],
};

const REPORT = {
  generatedAt: '2026-12-07T08:00:00.000Z',
  period: '7d',
  summary: 'Settimana positiva sul paper.',
  url: 'https://travis.example.com/reports/2026-12-07',
};

const WALLETS = {
  total: 2,
  items: [
    {
      address: WALLET_A,
      label: 'principale',
      state: 'active',
      paperEquitySol: 7.5,
      weight: 0.6,
      lastActivityAt: '2026-12-07T09:30:00.000Z',
      pendingRequests: 0,
    },
    {
      address: WALLET_B,
      label: 'secondario',
      state: 'paused',
      paperEquitySol: 3,
      weight: 0.4,
      lastActivityAt: '2026-12-07T08:30:00.000Z',
      pendingRequests: 1,
    },
  ],
};

const WALLET_DETAIL = { wallet: WALLETS.items[0] };

const WALLET_STATUS = {
  address: WALLET_A,
  state: 'active',
  healthy: true,
  lastCheckAt: '2026-12-07T09:58:00.000Z',
  pendingRequests: [{ type: 'pause', status: 'pending', requestedAt: '2026-12-07T09:40:00.000Z' }],
};

const LEADERBOARD = {
  window: '30d',
  items: [
    { rank: 1, address: WALLET_A, label: 'principale', score: 0.92, pnlSol: 1.4 },
    { rank: 2, address: WALLET_B, label: 'secondario', score: 0.71, pnlSol: 0.6 },
  ],
};

const CONTROL_PENDING = {
  requestId: 'req_test_1',
  status: 'pending',
  state: 'running',
  approval: { required: true, channel: 'telegram' },
  createdAt: '2026-12-07T10:01:00.000Z',
};

/** @param {string} pathname */
function defaultFixtureFor(pathname) {
  switch (pathname) {
    case PATHS.systemStatus: return SYSTEM_STATUS;
    case PATHS.scheduler: return SCHEDULER;
    case PATHS.paperSummary: return PAPER_SUMMARY;
    case PATHS.alerts: return ALERTS;
    case PATHS.report: return REPORT;
    case PATHS.wallets: return WALLETS;
    case PATHS.walletA: return WALLET_DETAIL;
    case PATHS.walletAStatus: return WALLET_STATUS;
    case PATHS.leaderboard: return LEADERBOARD;
    case PATHS.pause:
    case PATHS.stop:
    case PATHS.resume:
    case PATHS.walletAPropose:
    case PATHS.walletAPause:
    case PATHS.walletARetire:
      return CONTROL_PENDING;
    default:
      return undefined;
  }
}

/**
 * @param {object} [options]
 * @param {Record<string, any>} [options.fixtures] pathname -> JSON payload
 * @param {Record<string, any>} [options.behaviors] pathname -> behaviour name or object
 * @param {number} [options.port] 0 asks the OS for a free port
 */
export async function startMockBackend({ fixtures = {}, behaviors = {}, port: listenPort = 0 } = {}) {
  const fixtureMap = new Map(Object.entries(fixtures));
  const behaviorMap = new Map(Object.entries(behaviors));
  /** @type {Array<{ method?: string, path: string, headers: Record<string, any>, body: string }>} */
  const requests = [];
  /** @type {Set<NodeJS.Timeout>} */
  const timers = new Set();

  /** @param {import('node:http').ServerResponse} res */
  function send(res, status, payload, contentType = 'application/json; charset=utf-8', extraHeaders = {}) {
    if (res.writableEnded) return;
    const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
    res.writeHead(status, {
      'content-type': contentType,
      'content-length': Buffer.byteLength(body),
      ...extraHeaders,
    });
    res.end(body);
  }

  async function handle(req, res) {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    /** @type {Buffer[]} */
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString('utf8');
    requests.push({
      method: req.method,
      path: pathname,
      headers: { ...req.headers },
      body,
    });

    const behavior = behaviorMap.get(pathname) ?? 'ok';
    const fixture = fixtureMap.has(pathname) ? fixtureMap.get(pathname) : defaultFixtureFor(pathname);

    if (behavior && typeof behavior === 'object') {
      if (behavior.delayMs) await new Promise((resolve) => setTimeout(resolve, behavior.delayMs));
      if (behavior.raw !== undefined) {
        send(res, behavior.status ?? 200, behavior.raw, behavior.contentType ?? 'application/json; charset=utf-8', behavior.headers);
        return;
      }
      send(res, behavior.status ?? 200, behavior.json ?? {}, behavior.contentType ?? 'application/json; charset=utf-8', behavior.headers);
      return;
    }

    switch (behavior) {
      case 'timeout': {
        const timer = setTimeout(() => {
          timers.delete(timer);
          if (fixture === undefined) send(res, 404, { error: { code: 'not_found' } });
          else send(res, 200, fixture);
        }, 750);
        timers.add(timer);
        return;
      }
      case 'unauthorized':
        send(res, 401, { error: { code: 'unauthorized' } });
        return;
      case 'forbidden':
        send(res, 403, { error: { code: 'forbidden' } });
        return;
      case 'not_found':
        send(res, 404, { error: { code: 'not_found' } });
        return;
      case 'rate_limited':
        send(res, 429, { error: { code: 'rate_limited' } }, 'application/json; charset=utf-8', { 'retry-after': '0' });
        return;
      case 'server_error':
        send(res, 500, { error: { code: 'internal' } });
        return;
      case 'malformed':
        send(res, 200, '{"broken": ', 'application/json; charset=utf-8');
        return;
      case 'oversized':
        send(res, 200, JSON.stringify({ blob: 'x'.repeat(20_000) }));
        return;
      case 'redirect':
        send(res, 302, '', 'text/plain', { location: 'http://example.invalid/evil' });
        return;
      case 'html':
        send(res, 200, '<html><body>not json</body></html>', 'text/html; charset=utf-8');
        return;
      case 'ok':
      default:
        if (fixture === undefined) {
          send(res, 404, { error: { code: 'not_found' } });
          return;
        }
        send(res, 200, fixture);
    }
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      send(res, 500, { error: { code: 'mock_failure' } });
    });
  });

  await new Promise((resolve) => server.listen(listenPort, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;

  return {
    url: `http://127.0.0.1:${port}`,
    port,
    requests,
    /** @param {string} pathname @param {any} payload */
    setFixture(pathname, payload) {
      fixtureMap.set(pathname, payload);
    },
    /** @param {string} pathname @param {any} behavior */
    setBehavior(pathname, behavior) {
      behaviorMap.set(pathname, behavior);
    },
    clearBehaviors() {
      behaviorMap.clear();
    },
    async close() {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections?.();
      await closed;
    },
  };
}

/** Minimal Discord API mock for the interaction webhook (deferred reply edits). */
export async function startMockDiscord() {
  /** @type {any[]} */
  const edits = [];
  /** @type {Array<{ method?: string, path: string, headers: Record<string, any>, body: string }>} */
  const requests = [];
  let status = 200;

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      /** @type {Buffer[]} */
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString('utf8');
      requests.push({ method: req.method, path: url.pathname, headers: { ...req.headers }, body });

      const match = /^\/webhooks\/(\d+)\/([^/]+)\/messages\/@original$/.exec(url.pathname);
      if (req.method !== 'PATCH' || !match) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end('{"error":"not found"}');
        return;
      }
      if (status !== 200) {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end('{"error":"mock discord failure"}');
        return;
      }
      let parsed = null;
      try {
        parsed = JSON.parse(body);
      } catch {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end('{"error":"invalid json"}');
        return;
      }
      edits.push(parsed);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"id":"msg_mock"}');
    })().catch(() => {
      if (!res.writableEnded) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end('{"error":"mock failure"}');
      }
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;

  return {
    url: `http://127.0.0.1:${port}`,
    port,
    edits,
    requests,
    /** @param {number} next */
    setStatus(next) {
      status = next;
    },
    async close() {
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections?.();
      await closed;
    },
  };
}
