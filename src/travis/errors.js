/**
 * Backend error classification.
 *
 * Every failure is mapped to one kind; only the Italian user message is ever
 * shown to Discord users. Raw backend payloads are never echoed.
 */

export const ErrorKind = Object.freeze({
  BACKEND_DOWN: 'backend_down',
  UNAUTHORIZED: 'unauthorized',
  FORBIDDEN: 'forbidden',
  VALIDATION: 'validation_error',
  NOT_FOUND: 'not_found',
  RATE_LIMITED: 'rate_limited',
  SERVER_ERROR: 'server_error',
  BAD_RESPONSE: 'bad_response',
});

export class TravisError extends Error {
  /**
   * @param {string} kind one of ErrorKind
   * @param {string} message internal, English, never shown to users
   * @param {{ status?: number | null, code?: string | null, retryAfterMs?: number | null }} [meta]
   */
  constructor(kind, message, meta = {}) {
    super(message);
    this.name = 'TravisError';
    this.kind = kind;
    this.status = meta.status ?? null;
    this.code = meta.code ?? null;
    this.retryAfterMs = meta.retryAfterMs ?? null;
  }
}

const GENERIC = 'Errore temporaneo. Riprova tra poco.';

export const USER_MESSAGES = Object.freeze({
  [ErrorKind.BACKEND_DOWN]: 'Backend non raggiungibile. Riprova tra poco.',
  [ErrorKind.UNAUTHORIZED]: 'Il backend ha rifiutato le credenziali del bot.',
  [ErrorKind.FORBIDDEN]: 'Il backend ha rifiutato questa operazione.',
  [ErrorKind.VALIDATION]: 'Il backend ha rifiutato la richiesta per dati non validi.',
  [ErrorKind.NOT_FOUND]: 'Dato non disponibile.',
  [ErrorKind.RATE_LIMITED]: 'Troppe richieste al backend. Riprova tra poco.',
  [ErrorKind.SERVER_ERROR]: 'Errore interno del backend.',
  [ErrorKind.BAD_RESPONSE]: 'Risposta del backend non valida: dato non disponibile.',
});

/**
 * @param {unknown} error
 * @returns {string} Italian message safe for Discord
 */
export function userMessageFor(error) {
  if (error instanceof TravisError) return USER_MESSAGES[error.kind] ?? GENERIC;
  return GENERIC;
}
