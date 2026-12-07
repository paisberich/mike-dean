import { buildControlEmbed } from '../util/control.js';

/**
 * @param {object} input
 * @param {string} input.name
 * @param {string} input.description
 * @param {string} input.title
 * @param {'pause'|'stop'|'resume'} input.kind
 * @param {(travis: any, ctx: { interactionId: string }) => Promise<any>} input.call
 */
function controlCommand({ name, description, title, kind, call }) {
  return {
    definition: {
      name,
      description,
      type: 1,
      dm_permission: false,
      options: [],
    },
    prepare() {
      return {};
    },
    async execute(_prepared, { travis, interactionId }) {
      const response = await call(travis, { interactionId });
      return { embeds: [buildControlEmbed({ title, kind, response })] };
    },
  };
}

export const pause = controlCommand({
  name: 'pause',
  description: 'Chiede al backend di mettere in pausa (richiesta)',
  title: 'Comando pausa',
  kind: 'pause',
  call: (travis, ctx) => travis.requestPause(ctx),
});

export const stop = controlCommand({
  name: 'stop',
  description: 'Chiede al backend di fermare l attività (richiesta)',
  title: 'Comando stop',
  kind: 'stop',
  call: (travis, ctx) => travis.requestStop(ctx),
});

export const resume = controlCommand({
  name: 'resume',
  description: 'Chiede la ripresa: serve conferma del proprietario su Telegram',
  title: 'Comando ripresa',
  kind: 'resume',
  call: (travis, ctx) => travis.requestResume(ctx),
});
