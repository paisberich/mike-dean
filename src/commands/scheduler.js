import { COLORS } from '../discord/responses.js';
import { NA, dateTime, embed, field } from '../util/format.js';
import { truncate } from '../util/text.js';

export default {
  definition: {
    name: 'scheduler',
    description: 'Stato dello scheduler TRAVIS (sola lettura)',
    type: 1,
    dm_permission: false,
    options: [],
  },
  prepare() {
    return {};
  },
  async execute(_prepared, { travis, interactionId }) {
    const scheduler = await travis.getScheduler({ interactionId });
    const fields = [
      field('Scheduler', scheduler.enabled == null ? NA : scheduler.enabled ? 'attivo' : 'disattivo', true),
      field('Prossima esecuzione', scheduler.nextRunAt ? dateTime(scheduler.nextRunAt) : NA, true),
      field('Ultima esecuzione', scheduler.lastRunAt ? dateTime(scheduler.lastRunAt) : NA, true),
      field('Ultimo esito', scheduler.lastResult ?? NA, true),
    ];

    if (scheduler.jobs.length > 0) {
      const lines = scheduler.jobs.slice(0, 8).map((job) => {
        const state = job.enabled == null ? NA : job.enabled ? 'attivo' : 'disattivo';
        const next = job.nextRunAt ? ` · prossimo ${dateTime(job.nextRunAt)}` : '';
        return `• ${job.name ?? NA}: ${state}${next}`;
      });
      fields.push(field('Job', truncate(lines.join('\n'), 1000), false));
    }

    return {
      embeds: [embed({
        title: 'Scheduler TRAVIS',
        color: COLORS.neutral,
        fields,
        footer: 'Sola lettura',
      })],
    };
  },
};
