/**
 * Structured single-line JSON logger with redaction.
 *
 * Redaction is defence in depth: call sites must never pass secrets, and the
 * logger removes anything that looks like one anyway.
 */

const LEVEL_ORDER = Object.freeze({ debug: 10, info: 20, warn: 30, error: 40 });
const SENSITIVE_KEY_RE = /(token|secret|password|passwd|authorization|cookie|private[_-]?key|api[_-]?key)/i;
const BEARER_RE = /Bearer\s+[A-Za-z0-9._~+/=-]+/gi;
const DISCORD_TOKEN_SHAPE_RE = /\b[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{20,}\b/g;
const MAX_ARRAY_ITEMS = 50;
const MAX_OBJECT_KEYS = 60;
const MAX_DEPTH = 5;

export const REDACTED = '[redacted]';

/** @param {unknown} value */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export class Logger {
  /**
   * @param {object} options
   * @param {'debug'|'info'|'warn'|'error'} [options.level]
   * @param {string[]} [options.secrets] known secret values to scrub from every string
   * @param {(line: string, level: string) => void} [options.sink]
   * @param {() => string} [options.clock]
   * @param {string | null} [options.scope]
   */
  constructor({ level = 'info', secrets = [], sink, clock = () => new Date().toISOString(), scope = null } = {}) {
    this.level = LEVEL_ORDER[level] ? level : 'info';
    this.minLevel = LEVEL_ORDER[this.level];
    this.clock = clock;
    this.sink = sink ?? ((line, lvl) => {
      const stream = lvl === 'warn' || lvl === 'error' ? process.stderr : process.stdout;
      stream.write(`${line}\n`);
    });
    this.secrets = Array.from(new Set(secrets.filter((s) => typeof s === 'string' && s.length >= 8)))
      .sort((a, b) => b.length - a.length);
    this.scope = typeof scope === 'string' && scope !== '' ? scope : null;
  }

  debug(event, fields) {
    this.#emit('debug', event, fields);
  }

  info(event, fields) {
    this.#emit('info', event, fields);
  }

  warn(event, fields) {
    this.#emit('warn', event, fields);
  }

  error(event, fields) {
    this.#emit('error', event, fields);
  }

  /** @param {string} name */
  child(name) {
    return new Logger({
      level: this.level,
      secrets: this.secrets,
      sink: this.sink,
      clock: this.clock,
      scope: this.scope ? `${this.scope}.${name}` : name,
    });
  }

  #emit(level, event, fields) {
    if (LEVEL_ORDER[level] < this.minLevel) return;
    const redacted = this.#redact(fields ?? {});
    const safeFields = isPlainObject(redacted) ? redacted : { detail: redacted };
    delete safeFields.ts;
    delete safeFields.level;
    delete safeFields.event;
    const payload = { ts: this.clock(), level, event, ...safeFields };
    if (this.scope) payload.scope = this.scope;
    let line;
    try {
      line = JSON.stringify(payload);
    } catch {
      line = JSON.stringify({ ts: this.clock(), level, event, serializationError: true });
    }
    this.sink(line, level);
  }

  #scrub(value) {
    let out = value;
    for (const secret of this.secrets) {
      if (out.includes(secret)) out = out.split(secret).join(REDACTED);
    }
    out = out.replace(BEARER_RE, `Bearer ${REDACTED}`);
    out = out.replace(DISCORD_TOKEN_SHAPE_RE, REDACTED);
    return out;
  }

  #redact(value, depth = 0) {
    if (value === null || value === undefined) return value;
    const type = typeof value;
    if (type === 'string') return this.#scrub(value);
    if (type === 'number' || type === 'boolean') return value;
    if (type === 'bigint') return value.toString();
    if (type === 'function' || type === 'symbol') return '[unserializable]';
    if (value instanceof Error) {
      const out = {
        name: typeof value.name === 'string' ? value.name : 'Error',
        message: this.#scrub(String(value.message ?? '')),
        code: typeof value.code === 'string' || typeof value.code === 'number' ? value.code : null,
      };
      if (this.level === 'debug' && value.stack) {
        out.stack = this.#scrub(String(value.stack));
      }
      return out;
    }
    if (depth >= MAX_DEPTH) return '[depth-limit]';
    if (Array.isArray(value)) {
      const items = value.slice(0, MAX_ARRAY_ITEMS).map((item) => this.#redact(item, depth + 1));
      if (value.length > MAX_ARRAY_ITEMS) items.push(`[+${value.length - MAX_ARRAY_ITEMS} more]`);
      return items;
    }
    if (type === 'object') {
      /** @type {Record<string, unknown>} */
      const out = {};
      const keys = Object.keys(value).slice(0, MAX_OBJECT_KEYS);
      for (const key of keys) {
        const raw = value[key];
        if (SENSITIVE_KEY_RE.test(key)) {
          out[key] = REDACTED;
        } else if (/signature/i.test(key) && typeof raw === 'string' && raw.length > 20) {
          out[key] = REDACTED;
        } else {
          out[key] = this.#redact(raw, depth + 1);
        }
      }
      if (Object.keys(value).length > MAX_OBJECT_KEYS) out._truncated = true;
      return out;
    }
    return '[unserializable]';
  }
}

/** @param {object} [options] @returns {Logger} */
export function createLogger(options) {
  return new Logger(options);
}
