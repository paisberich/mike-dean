import { COLORS } from '../discord/responses.js';
import { NA, dateTime, duration, embed, field, stateLabel } from '../util/format.js';

export default {
  definition: {
    name: 'status',
    description: 'Stato del sistema TRAVIS (sola lettura)',
    type: 1,
    dm_permission: false,
    options: [],
  },
  prepare() {
    return {};
  },
  async execute(_prepared, { travis, interactionId }) {
    const status = await travis.getSystemStatus({ interactionId });
    const scheduler = status.scheduler?.enabled == null
      ? NA
      : status.scheduler.enabled
        ? 'attivo'
        : 'disattivo';
    const fields = [
      field('Stato', stateLabel(status.state), true),
      field('Modalità', status.mode ? status.mode.toUpperCase() : NA, true),
      field('Scheduler', scheduler, true),
      field('Versione', status.version ?? NA, true),
      field('Uptime', duration(status.uptimeSeconds), true),
      field('Aggiornato', status.updatedAt ? dateTime(status.updatedAt) : NA, true),
    ];
    if (status.paperOnly === false) {
      fields.push(field('⚠️ Modalità', 'il backend dichiara di NON essere paper-only', false));
    }
    return {
      embeds: [embed({
        title: 'Stato TRAVIS',
        color: status.paperOnly === false ? COLORS.warn : COLORS.neutral,
        fields,
        footer: 'Sola lettura · questo bot non esegue azioni di trading',
      })],
    };
  },
};
