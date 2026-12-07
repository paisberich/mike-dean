/**
 * Strict environment validation.
 *
 * Rules:
 * - every problem is reported by VARIABLE NAME only; values are never echoed;
 * - all problems are collected so one restart fixes everything;
 * - the effective configuration is frozen and contains no raw env access.
 */

const SNOWFLAKE_RE = /^\d{17,20}$/;
const HEX_64_RE = /^[0-9a-f]{64}$/i;
const BOT_TOKEN_RE = /^[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{20,}$/;
const LOG_LEVELS = new Set(['debug', 'info', 'warn', 'error']);
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export const DEFAULT_LIMITS = Object.freeze({
  port: 3000,
  logLevel: 'info',
  maxBodyBytes: 64 * 1024,
  timestampSkewSeconds: 300,
  dedupeTtlMs: 10 * 60 * 1000,
  dedupeMaxEntries: 2000,
  rateLimit: 10,
  rateLimitWindowMs: 60 * 1000,
  backendTimeoutMs: 5000,
  backendMaxResponseBytes: 256 * 1024,
  backendMaxRetriesGet: 2,
  backendMaxRetriesPost: 1,
});

export class ConfigError extends Error {
  /** @param {string[]} problems human readable, variable-name-only problems */
  constructor(problems) {
    super(`Invalid configuration (${problems.length} problem(s))`);
    this.name = 'ConfigError';
    this.problems = Object.freeze([...problems]);
  }
}

/**
 * @param {Record<string, string | undefined>} [env]
 * @returns {Readonly<object>} validated configuration
 */
export function loadConfig(env = process.env) {
  /** @type {string[]} */
  const problems = [];
  const fail = (name, why) => problems.push(`${name}: ${why}`);
  const raw = (name) => {
    const value = env[name];
    return typeof value === 'string' ? value.trim() : '';
  };
  const required = (name) => {
    const value = raw(name);
    if (!value) fail(name, 'is required');
    return value;
  };

  const appId = required('DISCORD_APP_ID');
  if (appId && !SNOWFLAKE_RE.test(appId)) fail('DISCORD_APP_ID', 'must be a Discord snowflake (17-20 digits)');

  const publicKey = required('DISCORD_PUBLIC_KEY');
  if (publicKey && !HEX_64_RE.test(publicKey)) fail('DISCORD_PUBLIC_KEY', 'must be 64 hexadecimal characters');

  // Optional for the webhook service; required by scripts/register-commands.js.
  const botToken = raw('DISCORD_BOT_TOKEN');
  if (botToken && !BOT_TOKEN_RE.test(botToken)) {
    fail('DISCORD_BOT_TOKEN', 'does not look like a Discord bot token');
  }

  const guildId = required('DISCORD_GUILD_ID');
  if (guildId && !SNOWFLAKE_RE.test(guildId)) fail('DISCORD_GUILD_ID', 'must be a Discord snowflake (17-20 digits)');

  const allowlistRaw = required('DISCORD_ALLOWED_USER_IDS');
  const allowedUserIds = [];
  if (allowlistRaw) {
    for (const part of allowlistRaw.split(',')) {
      const id = part.trim();
      if (!id) continue;
      if (!SNOWFLAKE_RE.test(id)) {
        fail('DISCORD_ALLOWED_USER_IDS', 'contains an entry that is not a Discord snowflake');
        break;
      }
      if (!allowedUserIds.includes(id)) allowedUserIds.push(id);
    }
    if (allowedUserIds.length === 0) fail('DISCORD_ALLOWED_USER_IDS', 'must contain at least one user id');
  }

  const apiUrlRaw = required('TRYN_API_URL');
  let apiBase = '';
  if (apiUrlRaw) {
    try {
      const parsed = new URL(apiUrlRaw);
      const isHttps = parsed.protocol === 'https:';
      const isLoopbackHttp = parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname);
      if (!isHttps && !isLoopbackHttp) {
        fail('TRYN_API_URL', 'must use https (http is accepted only for localhost development)');
      }
      if (parsed.username || parsed.password) fail('TRYN_API_URL', 'must not contain credentials');
      if (parsed.search) fail('TRYN_API_URL', 'must not contain a query string');
      if (parsed.hash) fail('TRYN_API_URL', 'must not contain a fragment');
      apiBase = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
    } catch {
      fail('TRYN_API_URL', 'is not a valid absolute URL');
    }
  }

  const apiToken = required('TRYN_DISCORD_API_TOKEN');
  if (apiToken && (!/^\S{16,}$/.test(apiToken))) {
    fail('TRYN_DISCORD_API_TOKEN', 'must be at least 16 characters without whitespace');
  }

  const portRaw = raw('PORT') || String(DEFAULT_LIMITS.port);
  const port = Number.parseInt(portRaw, 10);
  if (!/^\d{1,5}$/.test(portRaw) || !Number.isInteger(port) || port < 1 || port > 65535) {
    fail('PORT', 'must be an integer between 1 and 65535');
  }

  const logLevel = (raw('LOG_LEVEL') || DEFAULT_LIMITS.logLevel).toLowerCase();
  if (!LOG_LEVELS.has(logLevel)) fail('LOG_LEVEL', 'must be one of debug, info, warn, error');

  const discordApiRaw = raw('DISCORD_API_BASE') || 'https://discord.com/api/v10';
  let discordApiBase = '';
  try {
    const parsed = new URL(discordApiRaw);
    const isHttps = parsed.protocol === 'https:';
    const isLoopbackHttp = parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname);
    if (!isHttps && !isLoopbackHttp) {
      fail('DISCORD_API_BASE', 'must use https (http is accepted only for localhost development)');
    }
    if (parsed.username || parsed.password) fail('DISCORD_API_BASE', 'must not contain credentials');
    if (parsed.search) fail('DISCORD_API_BASE', 'must not contain a query string');
    if (parsed.hash) fail('DISCORD_API_BASE', 'must not contain a fragment');
    discordApiBase = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    fail('DISCORD_API_BASE', 'is not a valid absolute URL');
  }

  if (problems.length > 0) throw new ConfigError(problems);

  return Object.freeze({
    discord: Object.freeze({
      appId,
      publicKey: publicKey.toLowerCase(),
      botToken: botToken || null,
      guildId,
      allowedUserIds: Object.freeze(allowedUserIds),
      apiBase: discordApiBase,
    }),
    travis: Object.freeze({
      baseUrl: apiBase,
      token: apiToken,
      timeoutMs: DEFAULT_LIMITS.backendTimeoutMs,
      maxResponseBytes: DEFAULT_LIMITS.backendMaxResponseBytes,
      maxRetriesGet: DEFAULT_LIMITS.backendMaxRetriesGet,
      maxRetriesPost: DEFAULT_LIMITS.backendMaxRetriesPost,
    }),
    http: Object.freeze({
      port,
      maxBodyBytes: DEFAULT_LIMITS.maxBodyBytes,
      timestampSkewSeconds: DEFAULT_LIMITS.timestampSkewSeconds,
      dedupeTtlMs: DEFAULT_LIMITS.dedupeTtlMs,
      dedupeMaxEntries: DEFAULT_LIMITS.dedupeMaxEntries,
    }),
    rateLimit: Object.freeze({
      limit: DEFAULT_LIMITS.rateLimit,
      windowMs: DEFAULT_LIMITS.rateLimitWindowMs,
    }),
    logLevel,
  });
}

/**
 * Command registration needs only three variables, so it can run before the
 * TRAVIS backend exists. Values are never echoed.
 * @param {Record<string, string | undefined>} [env]
 */
export function loadRegistrationConfig(env = process.env) {
  /** @type {string[]} */
  const problems = [];
  const read = (name) => {
    const value = env[name];
    return typeof value === 'string' ? value.trim() : '';
  };

  const appId = read('DISCORD_APP_ID');
  if (!appId) problems.push('DISCORD_APP_ID: is required');
  else if (!SNOWFLAKE_RE.test(appId)) problems.push('DISCORD_APP_ID: must be a Discord snowflake (17-20 digits)');

  const botToken = read('DISCORD_BOT_TOKEN');
  if (!botToken) problems.push('DISCORD_BOT_TOKEN: is required');
  else if (!BOT_TOKEN_RE.test(botToken)) problems.push('DISCORD_BOT_TOKEN: does not look like a Discord bot token');

  const guildId = read('DISCORD_GUILD_ID');
  if (!guildId) problems.push('DISCORD_GUILD_ID: is required');
  else if (!SNOWFLAKE_RE.test(guildId)) problems.push('DISCORD_GUILD_ID: must be a Discord snowflake (17-20 digits)');

  if (problems.length > 0) throw new ConfigError(problems);
  return Object.freeze({ appId, botToken, guildId, apiBase: 'https://discord.com/api/v10' });
}
