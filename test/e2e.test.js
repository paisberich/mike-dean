import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { startMockBackend, startMockDiscord } from './helpers/mock-backend.js';
import { createDiscordSigner } from './helpers/sign.js';
import { APP_ID, GUILD_ID, USER_ID, interactionPayload, postInteraction, postRawInteraction } from './helpers/harness.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Ask the OS for a free port, then release it for the child process. */
async function freePort() {
  const probe = createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const address = probe.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

/**
 * @param {Record<string, string | undefined>} env
 */
function startChild(env) {
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const state = { stdout: '', stderr: '', exited: false, code: null, signal: null };
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    state.stdout += chunk;
  });
  child.stderr.on('data', (chunk) => {
    state.stderr += chunk;
  });
  const exited = new Promise((resolve) => {
    child.on('exit', (code, signal) => {
      state.exited = true;
      state.code = code;
      state.signal = signal;
      resolve({ code, signal });
    });
  });
  return { child, state, exited };
}

/** @param {{ state: any }} handle */
async function waitForPort(handle, timeoutMs = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const match = /"event":"server\.listening"[^\n]*"port":(\d+)/.exec(handle.state.stdout);
    if (match) return Number(match[1]);
    if (handle.state.exited) {
      throw new Error(`server exited before listening: ${handle.state.stderr || handle.state.stdout}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`server did not start: ${handle.state.stderr || handle.state.stdout}`);
}

test('startup fails fast and clearly when configuration is missing', async () => {
  const handle = startChild({ PATH: process.env.PATH ?? '' });
  const { code } = await handle.exited;

  assert.equal(code, 1);
  assert.match(handle.state.stderr, /configuration invalid/);
  assert.match(handle.state.stderr, /DISCORD_APP_ID: is required/);
  assert.match(handle.state.stderr, /TRYN_API_URL: is required/);
  assert.match(handle.state.stderr, /- /);
  assert.equal(handle.state.stderr.includes('\n    at '), false);
});

test('starts with valid env and answers a signed interaction end to end', async (t) => {
  const signer = createDiscordSigner();
  const backend = await startMockBackend();
  const discord = await startMockDiscord();
  const token = 'e2e-backend-token-0123456789';
  const port = await freePort();

  const handle = startChild({
    PATH: process.env.PATH ?? '',
    DISCORD_APP_ID: APP_ID,
    DISCORD_PUBLIC_KEY: signer.publicKeyHex,
    DISCORD_GUILD_ID: GUILD_ID,
    DISCORD_ALLOWED_USER_IDS: USER_ID,
    TRYN_API_URL: backend.url,
    TRYN_DISCORD_API_TOKEN: token,
    DISCORD_API_BASE: discord.url,
    PORT: String(port),
    LOG_LEVEL: 'info',
  });

  t.after(async () => {
    if (!handle.state.exited) handle.child.kill('SIGKILL');
    await backend.close();
    await discord.close();
  });

  const listeningPort = await waitForPort(handle);
  assert.equal(listeningPort, port);
  const url = `http://127.0.0.1:${listeningPort}`;

  const health = await fetch(`${url}/healthz`);
  assert.deepEqual(await health.json(), { ok: true });

  const unsigned = await postRawInteraction({ url, signer }, JSON.stringify(interactionPayload()), { signature: null });
  assert.equal(unsigned.status, 401);

  const payload = interactionPayload({ name: 'status' });
  const response = await postInteraction({ url, signer }, payload);
  assert.equal(response.status, 200);
  assert.equal(response.json.type, 5);
  assert.equal(response.json.data.flags, 64);

  const deadline = Date.now() + 5000;
  while (discord.edits.length === 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.equal(discord.edits.length, 1, 'the deferred reply must be delivered via webhook');
  const embed = discord.edits[0].embeds[0];
  assert.equal(embed.title, 'Stato TRAVIS');
  assert.equal(discord.edits[0].allowed_mentions.parse.length, 0);

  handle.child.kill('SIGTERM');
  const { code } = await handle.exited;
  assert.equal(code, 0, `expected a clean shutdown, got ${code}`);
  assert.equal(handle.state.stdout.includes(token), false);
  assert.equal(handle.state.stderr.includes(token), false);
});
