import { COLORS } from '../discord/responses.js';
import { userMessageFor } from '../travis/errors.js';
import { duration, embed, field, stateLabel } from '../util/format.js';

export default {
  definition: {
    name: 'health',
    description: 'Salute del bot e raggiungibilità del backend',
    type: 1,
    dm_permission: false,
    options: [],
  },
  prepare() {
    return {};
  },
  async execute(_prepared, { travis, interactionId, now, botStartedAt }) {
    const uptimeSeconds = Math.max(0, Math.round((now() - botStartedAt) / 1000));
    const fields = [field('Bot', `ok · uptime ${duration(uptimeSeconds)}`, true)];
    let color = COLORS.ok;

    try {
      const status = await travis.getSystemStatus({ interactionId });
      fields.push(field('Backend', status.state ? stateLabel(status.state) : 'raggiungibile', true));
      if (status.paperOnly != null) {
        fields.push(field('Paper-only', status.paperOnly ? 'sì' : 'NO — verificare', true));
      }
      if (status.paperOnly === false) color = COLORS.warn;
    } catch (error) {
      color = COLORS.danger;
      fields.push(field('Backend', userMessageFor(error), false));
    }

    return {
      embeds: [embed({
        title: 'Salute',
        color,
        fields,
        footer: 'Il bot risponde; lo stato del backend è quello dichiarato dal backend',
      })],
    };
  },
};
