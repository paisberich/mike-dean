/**
 * Solana address handling.
 *
 * A Solana account address is a base58 encoding of a 32-byte public key.
 * Conservative validation: base58 alphabet, 32-44 characters, and the decoded
 * value must be exactly 32 bytes.
 */

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const MIN_LENGTH = 32;
const MAX_LENGTH = 44;

/**
 * @param {string} input
 * @returns {Uint8Array | null} decoded bytes, or null when not valid base58
 */
export function decodeBase58(input) {
  if (typeof input !== 'string' || input.length === 0) return null;
  /** @type {number[]} */
  const bytes = [];
  let leadingZeros = 0;
  let sawNonZero = false;

  for (let i = 0; i < input.length; i += 1) {
    const carryValue = ALPHABET.indexOf(input[i]);
    if (carryValue < 0) return null;
    let carry = carryValue;
    for (let j = 0; j < bytes.length; j += 1) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
    if (carryValue !== 0) sawNonZero = true;
    if (!sawNonZero && carryValue === 0) leadingZeros += 1;
  }

  const body = bytes.reverse();
  const decoded = new Uint8Array(leadingZeros + body.length);
  decoded.set(body, leadingZeros);
  return decoded;
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidSolanaAddress(value) {
  if (typeof value !== 'string') return false;
  if (value.length < MIN_LENGTH || value.length > MAX_LENGTH) return false;
  const decoded = decodeBase58(value);
  return decoded !== null && decoded.length === 32;
}

/**
 * @param {unknown} value
 * @returns {string | null} the trimmed address when valid
 */
export function normalizeAddress(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return isValidSolanaAddress(trimmed) ? trimmed : null;
}

/**
 * @param {string} address
 * @param {number} [head]
 * @param {number} [tail]
 */
export function shortAddress(address, head = 4, tail = 4) {
  if (typeof address !== 'string') return '';
  if (address.length <= head + tail + 1) return address;
  return `${address.slice(0, head)}…${address.slice(-tail)}`;
}
