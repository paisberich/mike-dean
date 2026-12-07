/**
 * Control request rendering.
 *
 * Four distinct labels are mandated:
 *   richiesta inviata · acknowledged · fermato · fallito
 *
 * "fermato" is only ever written when the backend explicitly reports the
 * stopped state for a /stop request. No other path can produce it.
 */
import { COLORS } from '../discord/responses.js';
import { dateTime, embed, field, stateLabel } from './format.js';

export const CONTROL_LABELS = Object.freeze({
  requested: 'richiesta inviata',
  acknowledged: 'acknowledged',
  stopped: 'fermato',
  failed: 'fallito',
});

const EMERGENCY_NOTE = 'Telegram e il backend possono eseguire la stessa azione in modo indipendente: questo bot non è necessario per un arresto di emergenza.';
const RESUME_NOTE = 'La ripresa deve essere confermata dal proprietario su Telegram.';
const PROPOSE_NOTE = 'Il bot invia solo la richiesta: la decisione spetta al backend e al proprietario. La promozione del wallet non è disponibile da questo bot.';
const WALLET_NOTE = 'Il bot invia solo la richiesta: decide il backend. Nessuna azione è eseguita dal bot.';

/**
 * @param {any} response parsed control response (may be null)
 * @param {'pause'|'stop'|'resume'|'propose'|'wallet-pause'|'wallet-retire'} kind
 * @returns {{ key: string, label: string }}
 */
export function describeControlOutcome(response, kind) {
  const status = typeof response?.status === 'string' ? response.status.toLowerCase() : null;
  const state = typeof response?.state === 'string' ? response.state.toLowerCase() : null;

  if (status === 'rejected' || status === 'failed' || status === 'error') {
    return { key: 'failed', label: CONTROL_LABELS.failed };
  }
  if (kind === 'stop' && state === 'stopped') {
    return { key: 'stopped', label: CONTROL_LABELS.stopped };
  }
  if (status === 'acknowledged' || status === 'accepted' || status === 'completed' || status === 'applied') {
    return { key: 'acknowledged', label: CONTROL_LABELS.acknowledged };
  }
  // Unknown or pending status: never imply success.
  return { key: 'requested', label: CONTROL_LABELS.requested };
}

/** @param {string} kind */
function noteFor(kind) {
  if (kind === 'resume') return RESUME_NOTE;
  if (kind === 'propose') return PROPOSE_NOTE;
  if (kind === 'wallet-pause' || kind === 'wallet-retire') return WALLET_NOTE;
  return EMERGENCY_NOTE;
}

/**
 * @param {object} input
 * @param {string} input.title
 * @param {'pause'|'stop'|'resume'|'propose'|'wallet-pause'|'wallet-retire'} input.kind
 * @param {any} input.response
 */
export function buildControlEmbed({ title, kind, response }) {
  const outcome = describeControlOutcome(response, kind);
  const color = outcome.key === 'failed'
    ? COLORS.danger
    : outcome.key === 'stopped' || outcome.key === 'acknowledged'
      ? COLORS.ok
      : COLORS.warn;

  const description = [`**Esito:** ${outcome.label}`, noteFor(kind)].join('\n\n');
  const approval = response?.approvalRequired == null
    ? 'dato non disponibile'
    : response.approvalRequired
      ? `richiesta${response.approvalChannel ? ` (${response.approvalChannel})` : ''}`
      : 'non richiesta';

  const fields = [
    field('Richiesta', response?.requestId ?? 'dato non disponibile', true),
    field('Stato backend', response?.status ?? 'dato non disponibile', true),
    field('Stato dichiarato', response?.state ? stateLabel(response.state) : 'dato non disponibile', true),
    field('Approvazione', approval, true),
    field('Registrata', response?.createdAt ? dateTime(response.createdAt) : 'dato non disponibile', false),
  ];
  if (response?.message) fields.push(field('Messaggio backend', response.message, false));

  return embed({
    title,
    description,
    color,
    fields,
    footer: 'Client non fidato: nessuna azione è eseguita dal bot',
  });
}
