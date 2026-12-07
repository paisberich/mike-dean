import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigError, loadConfig, loadRegistrationConfig } from '../src/config.js';

function baseEnv(overrides = {}) {
  return {
    DISCORD_APP_ID: '123456789012345678',
    DISCORD_PUBLIC_KEY: 'a'.repeat(64),
    DISCORD_GUILD_ID: '987654321098765432',
    DISCORD_ALLOWED_USER_IDS: '111111111111111111',
    TRYN_API_URL: 'https://travis.example.com',
    TRYN_DISCORD_API_TOKEN: 'backend-token-0123456789',
    ...overrides,
  };
}

/** @param {Record<string, string>} env @returns {string} joined problems */
function loadProblems(env) {
  try {
    loadConfig(env);
  } catch (error) {
    assert.ok(error instanceof ConfigError, 'expected a ConfigError');
    return error.problems.join('\n');
  }
  assert.fail('expected loadConfig to throw');
}

test('loads a minimal valid environment with conservative defaults', () => {
  const config = loadConfig(baseEnv());
  assert.equal(config.http.port, 3000);
  assert.equal(config.logLevel, 'info');
  assert.equal(config.travis.baseUrl, 'https://travis.example.com');
  assert.equal(config.travis.timeoutMs, 5000);
  assert.equal(config.discord.apiBase, 'https://discord.com/api/v10');
  assert.equal(config.discord.botToken, null);
  assert.deepEqual(config.discord.allowedUserIds, ['111111111111111111']);
  assert.ok(Object.isFrozen(config));
});

test('normalises the allowlist: trims, deduplicates and keeps order', () => {
  const config = loadConfig(baseEnv({
    DISCORD_ALLOWED_USER_IDS: ' 111111111111111111 , 111111111111111111 , 222222222222222222 ',
  }));
  assert.deepEqual(config.discord.allowedUserIds, ['111111111111111111', '222222222222222222']);
});

test('strips trailing slashes and preserves an API path prefix', () => {
  const config = loadConfig(baseEnv({ TRYN_API_URL: 'https://host.example/travis/' }));
  assert.equal(config.travis.baseUrl, 'https://host.example/travis');
});

test('reports every missing variable by name and never echoes values', () => {
  const problems = loadProblems({ TRYN_DISCORD_API_TOKEN: 'super-secret-token-value' });
  assert.match(problems, /DISCORD_APP_ID: is required/);
  assert.match(problems, /DISCORD_PUBLIC_KEY: is required/);
  assert.match(problems, /DISCORD_GUILD_ID: is required/);
  assert.match(problems, /DISCORD_ALLOWED_USER_IDS: is required/);
  assert.match(problems, /TRYN_API_URL: is required/);
  assert.doesNotMatch(problems, /super-secret-token-value/);
});

test('rejects malformed application identifiers and keys', () => {
  assert.match(loadProblems(baseEnv({ DISCORD_APP_ID: 'not-a-snowflake' })), /DISCORD_APP_ID/);
  assert.match(loadProblems(baseEnv({ DISCORD_PUBLIC_KEY: 'abc' })), /DISCORD_PUBLIC_KEY/);
  assert.match(loadProblems(baseEnv({ DISCORD_GUILD_ID: '123' })), /DISCORD_GUILD_ID/);
  assert.match(loadProblems(baseEnv({ DISCORD_ALLOWED_USER_IDS: 'nope' })), /DISCORD_ALLOWED_USER_IDS/);
});

test('requires https for remote backends but allows loopback http', () => {
  assert.match(loadProblems(baseEnv({ TRYN_API_URL: 'http://travis.example.com' })), /TRYN_API_URL: must use https/);
  const local = loadConfig(baseEnv({ TRYN_API_URL: 'http://127.0.0.1:8080' }));
  assert.equal(local.travis.baseUrl, 'http://127.0.0.1:8080');
});

test('rejects credentials, query strings and fragments in the backend URL', () => {
  assert.match(loadProblems(baseEnv({ TRYN_API_URL: 'https://user:pass@travis.example.com' })), /must not contain credentials/);
  assert.match(loadProblems(baseEnv({ TRYN_API_URL: 'https://travis.example.com/?x=1' })), /must not contain a query string/);
  assert.match(loadProblems(baseEnv({ TRYN_API_URL: 'https://travis.example.com/#x' })), /must not contain a fragment/);
});

test('validates port, log level and the optional bot token', () => {
  assert.match(loadProblems(baseEnv({ PORT: 'abc' })), /PORT/);
  assert.match(loadProblems(baseEnv({ PORT: '70000' })), /PORT/);
  assert.match(loadProblems(baseEnv({ LOG_LEVEL: 'verbose' })), /LOG_LEVEL/);
  assert.match(loadProblems(baseEnv({ DISCORD_BOT_TOKEN: 'short' })), /DISCORD_BOT_TOKEN/);
});

test('registration config needs only the Discord variables', () => {
  const config = loadRegistrationConfig({
    DISCORD_APP_ID: '123456789012345678',
    DISCORD_BOT_TOKEN: 'aaaabbbbccccddddeeeeffff.gggggg.hhhhiiiijjjjkkkkllllmmmmnnnn',
    DISCORD_GUILD_ID: '987654321098765432',
  });
  assert.equal(config.appId, '123456789012345678');
  assert.equal(config.apiBase, 'https://discord.com/api/v10');
  assert.throws(() => loadRegistrationConfig({}), ConfigError);
});
