import alerts from './alerts.js';
import { pause, resume, stop } from './controls.js';
import health from './health.js';
import paper from './paper.js';
import report from './report.js';
import scheduler from './scheduler.js';
import status from './status.js';
import wallet from './wallet.js';

const LIST = [status, health, scheduler, paper, alerts, report, wallet, pause, stop, resume];

export const COMMANDS = new Map(LIST.map((command) => [command.definition.name, command]));

/**
 * Definitions sent to Discord by scripts/register-commands.js.
 * Validated locally so an invalid payload fails before the API call.
 * @returns {any[]}
 */
export function commandDefinitions() {
  const seen = new Set();
  return LIST.map((command) => {
    const definition = command.definition;
    const name = definition?.name;
    if (typeof name !== 'string' || !/^[a-z0-9_-]{1,32}$/.test(name)) {
      throw new Error(`invalid command name: ${String(name)}`);
    }
    if (seen.has(name)) throw new Error(`duplicate command name: ${name}`);
    seen.add(name);
    if (typeof definition.description !== 'string' || definition.description.length < 1 || definition.description.length > 100) {
      throw new Error(`invalid description length for command: ${name}`);
    }
    for (const option of definition.options ?? []) {
      if (typeof option.description !== 'string' || option.description.length > 100) {
        throw new Error(`invalid option description for command: ${name}`);
      }
    }
    return definition;
  });
}
