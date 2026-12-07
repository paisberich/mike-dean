#!/usr/bin/env node
/**
 * Runs the contract mock on a fixed port for local smoke testing:
 *
 *   npm run mock-backend
 *   TRYN_API_URL=http://127.0.0.1:8787 ...
 *
 * It implements docs/api-contract.md with sample data, never real trading data.
 * Test fixtures live in test/helpers/mock-backend.js.
 */
import { startMockBackend } from './mock-backend.js';

const port = Number(process.env.MOCK_PORT ?? 8787);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  process.stderr.write('mock-backend: MOCK_PORT must be an integer between 1 and 65535\n');
  process.exit(1);
}

const backend = await startMockBackend({ port });
process.stdout.write(`mock TRAVIS backend listening on ${backend.url}\n`);
process.stdout.write('press Ctrl+C to stop\n');

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  await backend.close();
  process.exit(0);
}

process.on('SIGINT', () => {
  void shutdown();
});
process.on('SIGTERM', () => {
  void shutdown();
});
