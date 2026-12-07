import test from 'node:test';
import assert from 'node:assert/strict';
import { createTravisClient, idempotencyKey } from '../src/travis/client.js';
import { PATHS, WALLET_A, startMockBackend } from './helpers/mock-backend.js';

const TOKEN = 'test-backend-token-0123456789';
const CTX = { interactionId: '900000000000000001' };

async function makeClient(t, { behaviors = {}, fixtures = {}, options = {} } = {}) {
  const backend = await startMockBackend({ behaviors, fixtures });
  t.after(() => backend.close());
  const client = createTravisClient({
    baseUrl: backend.url,
    token: TOKEN,
    timeoutMs: 250,
    maxResponseBytes: 2048,
    sleep: async () => {},
    ...options,
  });
  return { backend, client };
}

/** @param {() => Promise<any>} call @param {string} kind */
async function expectKind(call, kind) {
  try {
    await call();
  } catch (error) {
    assert.equal(error.name, 'TravisError');
    assert.equal(error.kind, kind);
    return error;
  }
  assert.fail(`expected a TravisError of kind ${kind}`);
}

test('parses a system status response and sends the bearer token', async (t) => {
  const { backend, client } = await makeClient(t);
  const status = await client.getSystemStatus(CTX);
  assert.equal(status.state, 'running');
  assert.equal(status.paperOnly, true);
  assert.equal(status.scheduler.enabled, true);

  const request = backend.requests[0];
  assert.equal(request.method, 'GET');
  assert.equal(request.path, PATHS.systemStatus);
  assert.equal(request.headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(request.headers.accept, 'application/json');
});

test('missing optional fields degrade to null instead of throwing', async (t) => {
  const { client } = await makeClient(t, {
    fixtures: { [PATHS.walletA]: { wallet: { address: WALLET_A } } },
  });
  const wallet = await client.getWallet(CTX, WALLET_A);
  assert.equal(wallet.address, WALLET_A);
  assert.equal(wallet.label, null);
  assert.equal(wallet.state, null);
  assert.equal(wallet.paperEquitySol, null);
});

test('401 is classified as unauthorized and is not retried', async (t) => {
  const { backend, client } = await makeClient(t, {
    behaviors: { [PATHS.systemStatus]: 'unauthorized' },
  });
  await expectKind(() => client.getSystemStatus(CTX), 'unauthorized');
  assert.equal(backend.requests.length, 1);
});

test('404 is classified as not found', async (t) => {
  const { client } = await makeClient(t, { behaviors: { [PATHS.report]: 'not_found' } });
  await expectKind(() => client.getReport(CTX), 'not_found');
});

test('GET retries twice on 5xx and then reports a server error', async (t) => {
  const { backend, client } = await makeClient(t, {
    behaviors: { [PATHS.systemStatus]: 'server_error' },
  });
  await expectKind(() => client.getSystemStatus(CTX), 'server_error');
  assert.equal(backend.requests.length, 3);
});

test('GET retries on 429 and then reports a rate limit', async (t) => {
  const { backend, client } = await makeClient(t, {
    behaviors: { [PATHS.scheduler]: 'rate_limited' },
  });
  await expectKind(() => client.getScheduler(CTX), 'rate_limited');
  assert.equal(backend.requests.length, 3);
});

test('malformed JSON is a bad_response and is not retried', async (t) => {
  const { backend, client } = await makeClient(t, {
    behaviors: { [PATHS.alerts]: 'malformed' },
  });
  const error = await expectKind(() => client.getAlerts(CTX), 'bad_response');
  assert.equal(error.code, 'malformed_json');
  assert.equal(backend.requests.length, 1);
});

test('oversized responses are rejected by the size cap', async (t) => {
  const { backend, client } = await makeClient(t, {
    behaviors: { [PATHS.alerts]: 'oversized' },
    options: { maxResponseBytes: 100 },
  });
  const error = await expectKind(() => client.getAlerts(CTX), 'bad_response');
  assert.equal(error.code, 'oversized');
  assert.equal(backend.requests.length, 1);
});

test('timeouts are backend_down and GET retries twice', async (t) => {
  const { backend, client } = await makeClient(t, {
    behaviors: { [PATHS.systemStatus]: 'timeout' },
    options: { timeoutMs: 100 },
  });
  const error = await expectKind(() => client.getSystemStatus(CTX), 'backend_down');
  assert.equal(error.code, 'timeout');
  assert.equal(backend.requests.length, 3);
});

test('redirects are refused (no token exfiltration)', async (t) => {
  const { client } = await makeClient(t, {
    behaviors: { [PATHS.pause]: 'redirect' },
  });
  await expectKind(() => client.requestPause(CTX), 'backend_down');
});

test('a non-JSON content type is a bad_response', async (t) => {
  const { client } = await makeClient(t, {
    behaviors: { [PATHS.systemStatus]: 'html' },
  });
  const error = await expectKind(() => client.getSystemStatus(CTX), 'bad_response');
  assert.equal(error.code, 'content_type');
});

test('POST is not retried on an HTTP error status', async (t) => {
  const { backend, client } = await makeClient(t, {
    behaviors: { [PATHS.stop]: 'server_error' },
  });
  await expectKind(() => client.requestStop(CTX), 'server_error');
  assert.equal(backend.requests.length, 1);
});

test('POST is retried once on a network failure with the same idempotency key', async (t) => {
  const { backend } = await makeClient(t);
  /** @type {Array<{ url: string, headers: Record<string, string> }>} */
  const calls = [];
  let failNext = true;
  const flakyFetch = async (url, init) => {
    calls.push({ url: String(url), headers: { ...init.headers } });
    if (failNext) {
      failNext = false;
      throw new TypeError('fetch failed');
    }
    return fetch(url, init);
  };
  const client = createTravisClient({
    baseUrl: backend.url,
    token: TOKEN,
    fetchImpl: flakyFetch,
    sleep: async () => {},
  });

  await client.requestPause(CTX);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].headers['idempotency-key'], calls[1].headers['idempotency-key']);
  assert.equal(backend.requests.length, 1);
});

test('idempotency keys are stable per interaction and endpoint', async (t) => {
  const { backend, client } = await makeClient(t);

  await client.requestPause(CTX);
  await client.requestPause(CTX);
  await client.requestStop(CTX);
  await client.requestPause({ interactionId: '900000000000000002' });

  const keys = backend.requests.map((request) => request.headers['idempotency-key']);
  assert.match(keys[0], /^md1-[0-9a-f]{64}$/);
  assert.equal(keys[0], keys[1]);
  assert.notEqual(keys[0], keys[2]);
  assert.notEqual(keys[0], keys[3]);
  assert.equal(idempotencyKey(CTX.interactionId, 'POST', '/controls/pause-requests'), keys[0]);
});

test('wallet addresses are validated before any HTTP request', async (t) => {
  const { backend, client } = await makeClient(t);

  await expectKind(() => client.getWallet(CTX, 'not-a-solana-address'), 'validation_error');
  await expectKind(() => client.getWallet(CTX, `${WALLET_A}/../other`), 'validation_error');
  await expectKind(() => client.requestWalletRetire(CTX, '1111'), 'validation_error');
  assert.equal(backend.requests.length, 0);
});

test('wallet paths use the validated address exactly once', async (t) => {
  const { backend, client } = await makeClient(t);
  await client.getWalletStatus(CTX, WALLET_A);
  assert.equal(backend.requests[0].path, PATHS.walletAStatus);
});
