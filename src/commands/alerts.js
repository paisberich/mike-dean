import { COLORS } from '../discord/responses.js';
import { NA, dateTime, embed, severityLabel } from '../util/format.js';
import { truncate } from '../util/text.js';

export default {
  definition: {
    name: 'alerts',
    description: 'Ultimi alert dal backend TRAVIS',
    type: 1,
    dm_permission: false,
    options: [],
  },
  prepare() {
    return {};
  },
  async execute(_prepared, { travis, interactionId }) {
    const { items } = await travis.getAlerts({ interactionId });
    if (items.length === 0) {
      return {
        embeds: [embed({
          title: 'Alert',
          description: 'Nessun alert.',
          color: COLORS.ok,
          footer: 'Sola lettura',
        })],
      };
    }

    const lines = items.slice(0, 10).map((alert) => {
      const severity = severityLabel(alert.severity);
      const when = alert.createdAt ? ` · ${dateTime(alert.createdAt)}` : '';
      const body = alert.message ? truncate(alert.message, 200) : NA;
      return `• **${severity}** — ${body}${when}`;
    });

    const hasCritical = items.some((alert) => ['critical', 'error'].includes(String(alert.severity ?? '').toLowerCase()));
    return {
      embeds: [embed({
        title: `Alert (${items.length})`,
        description: lines.join('\n'),
        color: hasCritical ? COLORS.danger : COLORS.warn,
        footer: 'Sola lettura · il bot non interviene',
      })],
    };
  },
};
