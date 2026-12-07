import { generateKeyPairSync, sign as cryptoSign } from 'node:crypto';

export function createDiscordSigner() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  const publicKeyHex = spki.subarray(spki.length - 32).toString('hex');

  return {
    publicKeyHex,
    /**
     * @param {string} body raw request body
     * @param {string} timestamp unix seconds
     * @returns {string} hex signature
     */
    sign(body, timestamp) {
      const message = Buffer.concat([Buffer.from(timestamp, 'utf8'), Buffer.from(body)]);
      return cryptoSign(null, message, privateKey).toString('hex');
    },
  };
}

let counter = 0;

/** @returns {string} a unique interaction id (digits only, as Discord sends) */
export function nextInteractionId() {
  counter += 1;
  return `${Date.now()}${String(counter).padStart(3, '0')}`;
}
