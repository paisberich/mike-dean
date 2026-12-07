/**
 * Discord interaction signature verification (Ed25519).
 *
 * Discord signs `timestamp + rawBody` with the application's private key. The
 * public key is the 32-byte raw key shown in the Developer Portal, so it is
 * wrapped in a DER SPKI header before being handed to node:crypto.
 *
 * Verification MUST run on the exact raw bytes received, before JSON parsing.
 */
import { createPublicKey, verify as cryptoVerify } from 'node:crypto';

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const HEX_64_RE = /^[0-9a-f]{64}$/i;
const HEX_128_RE = /^[0-9a-f]{128}$/i;
const DECIMAL_RE = /^\d{1,12}$/;

export class SignatureVerifier {
  /**
   * @param {object} options
   * @param {string} options.publicKeyHex 64 hex characters (raw Ed25519 public key)
   * @param {() => number} [options.clock] milliseconds
   * @param {number} [options.maxSkewMs]
   */
  constructor({ publicKeyHex, clock = () => Date.now(), maxSkewMs = 5 * 60 * 1000 }) {
    if (typeof publicKeyHex !== 'string' || !HEX_64_RE.test(publicKeyHex)) {
      throw new Error('SignatureVerifier requires a 64 character hex public key');
    }
    if (!Number.isFinite(maxSkewMs) || maxSkewMs <= 0) {
      throw new Error('SignatureVerifier requires a positive maxSkewMs');
    }
    this.publicKey = createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKeyHex, 'hex')]),
      format: 'der',
      type: 'spki',
    });
    this.clock = clock;
    this.maxSkewMs = maxSkewMs;
  }

  /**
   * @param {object} input
   * @param {string | undefined} input.signature X-Signature-Ed25519
   * @param {string | undefined} input.timestamp X-Signature-Timestamp (unix seconds)
   * @param {Buffer} input.rawBody
   * @returns {{ ok: true } | { ok: false, reason: string }}
   */
  verify({ signature, timestamp, rawBody }) {
    if (typeof signature !== 'string' || !HEX_128_RE.test(signature)) {
      return { ok: false, reason: 'missing_or_malformed_signature' };
    }
    if (typeof timestamp !== 'string' || !DECIMAL_RE.test(timestamp)) {
      return { ok: false, reason: 'missing_or_malformed_timestamp' };
    }
    const timestampMs = Number.parseInt(timestamp, 10) * 1000;
    const now = this.clock();
    if (!Number.isFinite(timestampMs) || Math.abs(now - timestampMs) > this.maxSkewMs) {
      return { ok: false, reason: 'stale_timestamp' };
    }
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
      return { ok: false, reason: 'missing_body' };
    }

    let valid = false;
    try {
      valid = cryptoVerify(
        null,
        Buffer.concat([Buffer.from(timestamp, 'utf8'), rawBody]),
        this.publicKey,
        Buffer.from(signature, 'hex'),
      );
    } catch {
      return { ok: false, reason: 'verification_error' };
    }
    return valid ? { ok: true } : { ok: false, reason: 'invalid_signature' };
  }
}
