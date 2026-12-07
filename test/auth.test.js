import test from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter } from '../src/discord/ratelimit.js';
import {
  GUILD_ID,
  OTHER_GUILD_ID,
  OTHER_USER_ID,
  interactionPayload,
  postInteraction,
  postRawInteraction,
  startHarness,
} from './helpers/harness.js';

test('PING is answered with PONG and never touches the backend', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const response = await postInteraction(harness, interactionPayload({ type: 1 }));
  assert.equal(response.status, 200);
  assert.deepEqual(response.json, { type: 1 });
  assert.equal(harness.backend.requests.length, 0);
});

test('missing signature headers are rejected with 401', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const raw = JSON.stringify(interactionPayload());
  const response = await postRawInteraction(harness, raw, { signature: null });
  assert.equal(response.status, 401);

  const noTimestamp = await postRawInteraction(harness, raw, { timestamp: null });
  assert.equal(noTimestamp.status, 401);
  assert.equal(harness.backend.requests.length, 0);
});

test('a signature from the wrong key is rejected with 401', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const response = await postInteraction(harness, interactionPayload(), { signer: harness.impostor });
  assert.equal(response.status, 401);
  assert.equal(harness.backend.requests.length, 0);
});

test('a tampered body is rejected with 401', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const payload = interactionPayload();
  const sentBody = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signedBody = JSON.stringify({ ...payload, token: 'attacker-token' });
  const signature = harness.signer.sign(signedBody, timestamp);

  const response = await postRawInteraction(harness, sentBody, { signature, timestamp });
  assert.equal(response.status, 401);
});

test('stale and future timestamps are rejected with 401', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const nowSeconds = Math.floor(Date.now() / 1000);
  const stale = await postInteraction(harness, interactionPayload(), { timestamp: String(nowSeconds - 400) });
  assert.equal(stale.status, 401);

  const future = await postInteraction(harness, interactionPayload(), { timestamp: String(nowSeconds + 400) });
  assert.equal(future.status, 401);
  assert.equal(harness.backend.requests.length, 0);
});

test('a replayed interaction id returns the cached response and runs once', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const payload = interactionPayload({ name: 'status' });
  const first = await postInteraction(harness, payload);
  await harness.app.idle();
  const second = await postInteraction(harness, payload);

  assert.equal(first.status, 200);
  assert.equal(first.json.type, 5);
  assert.deepEqual(second.json, first.json);
  assert.equal(harness.backend.requests.length, 1);
  assert.equal(harness.discord.edits.length, 1);
  assert.ok(harness.logs.some((line) => line.includes('interaction.replay')));
});

test('a user outside the allowlist gets a generic ephemeral refusal', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const response = await postInteraction(harness, interactionPayload({ userId: OTHER_USER_ID }));
  assert.equal(response.status, 200);
  assert.equal(response.json.type, 4);
  assert.equal(response.json.data.flags, 64);
  assert.equal(response.json.data.content, 'Non autorizzato.');
  assert.deepEqual(response.json.data.allowed_mentions, { parse: [] });
  assert.equal(harness.backend.requests.length, 0);
});

test('the wrong guild is refused', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const response = await postInteraction(harness, interactionPayload({ guildId: OTHER_GUILD_ID }));
  assert.equal(response.json.type, 4);
  assert.equal(response.json.data.content, 'Non autorizzato.');
  assert.equal(harness.backend.requests.length, 0);
});

test('direct messages are refused', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const response = await postInteraction(harness, interactionPayload({ guildId: null }));
  assert.equal(response.json.type, 4);
  assert.equal(response.json.data.content, 'Non autorizzato.');
  assert.equal(harness.backend.requests.length, 0);

  const log = harness.logs.find((line) => line.includes('refused_unauthorized'));
  assert.ok(log);
  assert.match(log, /direct_message/);
});

test('per-user rate limiting refuses the third command in the window', async (t) => {
  const harness = await startHarness({
    rateLimiter: new RateLimiter({ limit: 2, windowMs: 60_000 }),
  });
  t.after(() => harness.close());

  const first = await postInteraction(harness, interactionPayload({ name: 'status' }));
  const second = await postInteraction(harness, interactionPayload({ name: 'health' }));
  const third = await postInteraction(harness, interactionPayload({ name: 'status' }));

  assert.equal(first.json.type, 5);
  assert.equal(second.json.type, 5);
  assert.equal(third.json.type, 4);
  assert.match(third.json.data.content, /Troppe richieste\. Riprova tra \d+ s\./);
  await harness.app.idle();
});

test('malformed JSON with a valid signature is rejected with 400', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const response = await postRawInteraction(harness, '{"type":2,');
  assert.equal(response.status, 400);
});

test('oversized bodies are rejected with 413', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const payload = interactionPayload();
  payload.padding = 'x'.repeat(70_000);
  const response = await postInteraction(harness, payload);
  assert.equal(response.status, 413);
  assert.equal(harness.backend.requests.length, 0);
});

test('unsupported interaction types and invalid envelopes are rejected', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const component = await postInteraction(harness, interactionPayload({ type: 3 }));
  assert.equal(component.status, 400);

  const invalidId = await postRawInteraction(harness, JSON.stringify({ id: 'abc', type: 2 }));
  assert.equal(invalidId.status, 400);
});

test('a signed interaction for another application is rejected', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const payload = interactionPayload();
  payload.application_id = '111111111111111111';
  const response = await postInteraction(harness, payload);
  assert.equal(response.status, 401);
  assert.equal(harness.backend.requests.length, 0);
});

test('an interaction token that is not URL-safe is rejected', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const response = await postInteraction(harness, interactionPayload({ token: '../../evil' }));
  assert.equal(response.status, 400);
  assert.equal(harness.backend.requests.length, 0);
});

test('healthz returns only {"ok":true} and unknown routes 404', async (t) => {
  const harness = await startHarness();
  t.after(() => harness.close());

  const health = await fetch(`${harness.url}/healthz`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });

  const trailingSlash = await fetch(`${harness.url}/healthz/`);
  assert.equal(trailingSlash.status, 200);

  const wrongMethod = await fetch(`${harness.url}/healthz`, { method: 'POST' });
  assert.equal(wrongMethod.status, 405);

  const missing = await fetch(`${harness.url}/not-a-route`);
  assert.equal(missing.status, 404);
  assert.equal(GUILD_ID.length, 18);
});
