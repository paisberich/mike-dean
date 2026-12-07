import { COLORS } from '../discord/responses.js';
import { ErrorKind, TravisError } from '../travis/errors.js';
import { NA, dateTime, embed, field } from '../util/format.js';

export default {
  definition: {
    name: 'report',
    description: 'Ultimo report TRAVIS disponibile',
    type: 1,
    dm_permission: false,
    options: [],
  },
  prepare() {
    return {};
  },
  async execute(_prepared, { travis, interactionId }) {
    try {
      const report = await travis.getReport({ interactionId });
      return {
        embeds: [embed({
          title: 'Report TRAVIS',
          description: report.summary ?? NA,
          color: COLORS.neutral,
          fields: [
            field('Generato', report.generatedAt ? dateTime(report.generatedAt) : NA, true),
            field('Periodo', report.period ?? NA, true),
            field('Link', report.url ? `\`${report.url}\`` : NA, false),
          ],
          footer: 'Sola lettura',
        })],
      };
    } catch (error) {
      if (error instanceof TravisError && error.kind === ErrorKind.NOT_FOUND) {
        return {
          embeds: [embed({
            title: 'Report',
            description: 'Report non ancora disponibile.',
            color: COLORS.warn,
            footer: 'Il backend non ha ancora prodotto un report',
          })],
        };
      }
      throw error;
    }
  },
};
