/**
 * Formatting helpers for Italian, phone-sized embeds.
 *
 * Missing values are always rendered as `dato non disponibile`, never as zero
 * or as an empty field.
 */
import { LIMITS } from '../discord/responses.js';
import { truncate } from './text.js';

export const NA = 'dato non disponibile';
export const SIM = 'SIMULATO';

/** @type {Map<number, Intl.NumberFormat>} */
const numberFormats = new Map();

/**
 * @param {unknown} value
 * @param {number} [digits]
 * @returns {string}
 */
export function fmtNumber(value, digits = 4) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return NA;
  let format = numberFormats.get(digits);
  if (!format) {
    format = new Intl.NumberFormat('it-IT', { maximumFractionDigits: digits });
    numberFormats.set(digits, format);
  }
  return format.format(value);
}

/**
 * @param {unknown} value
 * @param {{ digits?: number, signed?: boolean }} [options]
 * @returns {string}
 */
export function money(value, { digits = 4, signed = false } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return NA;
  const prefix = signed && value > 0 ? '+' : '';
  return `${prefix}${fmtNumber(value, digits)} SOL`;
}

/**
 * Fraction (0.55) rendered as a percentage.
 * @param {unknown} value
 * @returns {string}
 */
export function fraction(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return NA;
  return `${fmtNumber(value * 100, 1)}%`;
}

/**
 * Already-percentage value (12.5) rendered as a percentage.
 * @param {unknown} value
 * @returns {string}
 */
export function percentValue(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return NA;
  return `${fmtNumber(value, 1)}%`;
}

/**
 * @param {unknown} value
 * @returns {string}
 */
export function integerText(value) {
  if (typeof value !== 'number' || !Number.isInteger(value)) return NA;
  return fmtNumber(value, 0);
}

/** @type {Intl.DateTimeFormat | null} */
let dateTimeFormat = null;
try {
  dateTimeFormat = new Intl.DateTimeFormat('it-IT', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Europe/Rome',
  });
} catch {
  dateTimeFormat = null;
}

/**
 * @param {unknown} value ISO timestamp
 * @returns {string}
 */
export function dateTime(value) {
  if (typeof value !== 'string') return NA;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return NA;
  if (!dateTimeFormat) return date.toISOString();
  return `${dateTimeFormat.format(date)} (Roma)`;
}

/**
 * @param {unknown} seconds
 * @returns {string}
 */
export function duration(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return NA;
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days}g ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m`;
  return `${total}s`;
}

const STATE_LABELS = Object.freeze({
  running: 'attivo',
  active: 'attivo',
  ok: 'ok',
  healthy: 'ok',
  paused: 'in pausa',
  stopped: 'fermo',
  degraded: 'degradato',
  retired: 'ritirato',
  proposed: 'proposto',
  pending: 'in attesa',
  open: 'aperto',
  closed: 'chiuso',
});

/**
 * @param {unknown} value
 * @returns {string}
 */
export function stateLabel(value) {
  if (typeof value !== 'string' || value.trim() === '') return NA;
  const key = value.trim().toLowerCase().replace(/[*_`~|>\\]/g, '');
  return STATE_LABELS[key] ?? truncate(key || value.trim(), 40);
}

const SEVERITY_LABELS = Object.freeze({
  info: 'info',
  notice: 'info',
  warning: 'avviso',
  warn: 'avviso',
  critical: 'critico',
  error: 'critico',
});

/**
 * @param {unknown} value
 * @returns {string}
 */
export function severityLabel(value) {
  if (typeof value !== 'string' || value.trim() === '') return 'info';
  const key = value.trim().toLowerCase().replace(/[*_`~|>\\]/g, '');
  return SEVERITY_LABELS[key] ?? (truncate(key, 20) || 'altro');
}

/**
 * @param {string} name
 * @param {unknown} value
 * @param {boolean} [inline]
 * @returns {{ name: string, value: string, inline: boolean }}
 */
export function field(name, value, inline = false) {
  const rendered = value === null || value === undefined || value === ''
    ? NA
    : truncate(String(value), LIMITS.fieldValue);
  return { name: truncate(name, LIMITS.fieldName), value: rendered, inline };
}

/**
 * Build an embed, dropping absent optional parts.
 * @param {{ title?: string, description?: string, color?: number, fields?: Array<any>, footer?: string }} input
 */
export function embed({ title, description, color, fields, footer }) {
  /** @type {Record<string, any>} */
  const out = {};
  if (title) out.title = title;
  if (description) out.description = description;
  if (typeof color === 'number') out.color = color;
  const cleanedFields = Array.isArray(fields)
    ? fields.filter((entry) => entry && typeof entry.name === 'string' && typeof entry.value === 'string')
    : [];
  if (cleanedFields.length > 0) out.fields = cleanedFields;
  if (footer) out.footer = { text: footer };
  return out;
}
