/**
 * Interaction data parsing.
 *
 * Shape (subset of Discord's documentation):
 * { name, options: [ { type: 1 (SUB_COMMAND), name, options: [ { type: 3, name, value } ] } ] }
 */

const SUB_COMMAND = 1;
const SUB_COMMAND_GROUP = 2;

/** @param {any} value */
function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * @param {any} list
 * @returns {Record<string, string | number | boolean>}
 */
function collectOptions(list) {
  // Null prototype so an option literally named __proto__ cannot change the object.
  /** @type {Record<string, string | number | boolean>} */
  const options = Object.create(null);
  if (!Array.isArray(list)) return options;
  for (const option of list) {
    if (!isObject(option) || typeof option.name !== 'string') continue;
    const value = option.value;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      options[option.name] = value;
    }
  }
  return options;
}

/**
 * @param {any} data interaction.data
 * @returns {{ name: string, subcommand: string | null, options: Record<string, string | number | boolean> } | null}
 */
export function parseInteractionData(data) {
  if (!isObject(data) || typeof data.name !== 'string' || data.name.length === 0) return null;
  const name = data.name.toLowerCase();
  const options = Array.isArray(data.options) ? data.options : [];
  const sub = options.find((option) => isObject(option) && (option.type === SUB_COMMAND || option.type === SUB_COMMAND_GROUP));
  if (sub && typeof sub.name === 'string') {
    return { name, subcommand: sub.name.toLowerCase(), options: collectOptions(sub.options) };
  }
  return { name, subcommand: null, options: collectOptions(options) };
}
