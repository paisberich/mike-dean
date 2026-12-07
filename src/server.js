/**
 * Process entry point: validate configuration, start the HTTPS-facing HTTP
 * server, and shut down cleanly on SIGTERM/SIGINT.
 */
import { createServer } from 'node:http';
import { createApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { createInteractionWebhook } from './discord/webhook.js';
import { createLogger } from './logger.js';
import { createTravisClient } from './travis/client.js';

function failConfiguration(error) {
  const problems = error instanceof ConfigError
    ? error.problems
    : ['unexpected configuration error'];
  const message = [
    'mike-dean: configuration invalid. Fix these environment variables and restart:',
    ...problems.map((problem) => `- ${problem}`),
  ].join('\n');
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function main() {
  /** @type {Readonly<any>} */
  let config;
  try {
    config = loadConfig(process.env);
  } catch (error) {
    failConfiguration(error);
    return;
  }

  const logger = createLogger({
    level: config.logLevel,
    secrets: [config.discord.botToken, config.travis.token].filter(Boolean),
  });

  const travis = createTravisClient({
    baseUrl: config.travis.baseUrl,
    token: config.travis.token,
    logger,
    timeoutMs: config.travis.timeoutMs,
    maxResponseBytes: config.travis.maxResponseBytes,
    maxRetriesGet: config.travis.maxRetriesGet,
    maxRetriesPost: config.travis.maxRetriesPost,
  });

  const webhook = createInteractionWebhook({
    appId: config.discord.appId,
    apiBase: config.discord.apiBase,
    logger,
  });

  const app = createApp({ config, logger, travis, webhook });
  const server = createServer(app.handler);
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  server.keepAliveTimeout = 5_000;

  server.on('clientError', (error, socket) => {
    logger.warn('server.client_error', { message: error instanceof Error ? error.message : 'unknown' });
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  });
  server.on('error', (error) => {
    logger.error('server.error', { err: error });
    process.exitCode = 1;
  });

  server.listen(config.http.port, () => {
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : config.http.port;
    logger.info('server.listening', { port, node: process.version });
  });

  let shuttingDown = false;
  /** @param {string} signal */
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('server.shutdown_started', { signal });

    const forced = setTimeout(() => {
      logger.warn('server.shutdown_forced');
      process.exit(1);
    }, 10_000);
    forced.unref();

    const closed = new Promise((resolve) => server.close(resolve));
    server.closeIdleConnections?.();
    await closed;
    await app.idle();
    clearTimeout(forced);
    logger.info('server.shutdown_complete');
    process.exit(0);
  }

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('unhandledRejection', (reason) => {
    logger.error('process.unhandled_rejection', {
      err: reason instanceof Error ? reason : String(reason),
    });
  });
  process.on('uncaughtException', (error) => {
    logger.error('process.uncaught_exception', { err: error });
    process.exit(1);
  });
}

main();
