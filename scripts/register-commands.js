#!/usr/bin/env node
/**
 * Registers the slash commands as GUILD commands (bulk overwrite, idempotent).
 *
 * Uses DISCORD_BOT_TOKEN; the token is never printed. Requires DISCORD_APP_ID
 * and DISCORD_GUILD_ID. `--dry-run` prints the payload without calling Discord.
 */
import { commandDefinitions } from '../src/commands/index.js';
import { ConfigError, loadRegistrationConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';

const DRY_RUN = process.argv.includes('--dry-run');

function failConfiguration(error) {
  const problems = error instanceof ConfigError ? error.problems : ['unexpected configuration error'];
  process.stderr.write([
    'mike-dean: cannot register commands. Fix these environment variables:',
    ...problems.map((problem) => `- ${problem}`),
  ].join('\n') + '\n');
  process.exit(1);
}

async function main() {
  let config;
  try {
    config = loadRegistrationConfig(process.env);
  } catch (error) {
    failConfiguration(error);
    return;
  }

  const logger = createLogger({ level: 'info', secrets: [config.botToken] });
  const definitions = commandDefinitions();

  if (DRY_RUN) {
    process.stdout.write(`${JSON.stringify(definitions, null, 2)}\n`);
    logger.info('commands.dry_run', { count: definitions.length });
    return;
  }

  const url = `${config.apiBase}/applications/${config.appId}/guilds/${config.guildId}/commands`;
  let response;
  try {
    response = await fetch(url, {
      method: 'PUT',
      headers: {
        authorization: `Bot ${config.botToken}`,
        'content-type': 'application/json',
        'user-agent': 'mike-dean/1.0',
      },
      body: JSON.stringify(definitions),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    logger.error('commands.register_failed', {
      reason: error instanceof Error ? error.message : 'network error',
    });
    process.exitCode = 1;
    return;
  }

  if (!response.ok) {
    let detail = null;
    try {
      const body = await response.json();
      detail = body && typeof body === 'object' ? body.message ?? body.code ?? null : null;
    } catch {
      detail = null;
    }
    logger.error('commands.register_failed', { status: response.status, detail });
    process.exitCode = 1;
    return;
  }

  let registered = null;
  try {
    registered = await response.json();
  } catch {
    registered = null;
  }
  const count = Array.isArray(registered) ? registered.length : definitions.length;
  logger.info('commands.registered', {
    guildId: config.guildId,
    count,
    names: definitions.map((definition) => definition.name),
  });
}

main().catch(() => {
  process.stderr.write('mike-dean: command registration failed unexpectedly\n');
  process.exit(1);
});
