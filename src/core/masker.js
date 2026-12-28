import { createHash, createHmac } from 'node:crypto';
import { DEFAULT_MASKING_MODE } from '../config/defaults.js';

const TYPE_TAGS = Object.freeze({
  ssn: '[SSN]',
  credit_card: '[CREDIT_CARD]',
  email: '[EMAIL]',
  phone: '[PHONE]',
  ipv4: '[IP_ADDRESS]',
  dob: '[DOB]',
});

/**
 * Masks a detected PII string according to the configured strategy.
 *
 * Modes:
 * - `tag`: replaces with typed placeholder (e.g. `[SSN]`)
 * - `partial`: preserves minimal non-identifying suffix (e.g. `***-**-6789`)
 * - `full`: replaces alphanumeric characters with `*` preserving delimiters
 * - `hash`: deterministic salted HMAC-SHA256 (or SHA-256 fallback) token
 *
 * @param {string} type
 * @param {string} rawValue
 * @param {{ mode?: string, hmacSecret?: string }} [options]
 * @returns {string}
 */
export function maskValue(type, rawValue, options = {}) {
  const mode = options.mode || DEFAULT_MASKING_MODE;

  switch (mode) {
    case 'tag':
      return TYPE_TAGS[type] || '[REDACTED]';

    case 'partial':
      return maskPartial(type, rawValue);

    case 'full':
      return rawValue.replace(/[A-Za-z0-9]/g, '*');

    case 'hash':
      return maskHash(type, rawValue, options.hmacSecret);

    default:
      throw new Error(`Unsupported masking mode: ${mode}`);
  }
}

function maskPartial(type, value) {
  switch (type) {
    case 'ssn': {
      const digits = value.replace(/\D/g, '');
      const last4 = digits.slice(-4);
      return `***-**-${last4}`;
    }
    case 'credit_card': {
      const digits = value.replace(/\D/g, '');
      const last4 = digits.slice(-4);
      return `****-****-****-${last4}`;
    }
    case 'phone': {
      const digits = value.replace(/\D/g, '');
      const last4 = digits.slice(-4);
      return `***-***-${last4}`;
    }
    case 'email': {
      const atIdx = value.indexOf('@');
      if (atIdx <= 0) return '[EMAIL]';
      const first = value[0];
      const domain = value.slice(atIdx);
      return `${first}***${domain}`;
    }
    case 'ipv4': {
      const parts = value.split('.');
      if (parts.length !== 4) return '[IP_ADDRESS]';
      return `${parts[0]}.${parts[1]}.*.*`;
    }
    case 'dob': {
      const yearMatch = /(19|20)\d{2}/.exec(value);
      return yearMatch ? `**-**-${yearMatch[0]}` : '[DOB]';
    }
    default:
      return value.replace(/[A-Za-z0-9]/g, '*');
  }
}

function maskHash(type, value, secret) {
  const digest = secret
    ? createHmac('sha256', secret).update(value).digest('hex')
    : createHash('sha256').update(value).digest('hex');
  const tag = type.toUpperCase();
  return `[${tag}:${digest.slice(0, 12)}]`;
}
