import { redactText } from '../core/redactor.js';

/**
 * Recursively redacts string values inside a JSON document while preserving
 * object keys, nested structure, numbers, booleans, and nulls.
 *
 * @param {Buffer | string} input
 * @param {object} [options]
 */
export function redactJson(input, options = {}) {
  const raw = Buffer.isBuffer(input) ? input.toString('utf8') : String(input);
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON input: ${err.message}`);
  }

  const findings = [];
  let cursor = 0;

  function walk(node) {
    if (typeof node === 'string') {
      const result = redactText(node, { ...options, offsetBase: cursor });
      for (const f of result.findings) {
        findings.push(f);
      }
      cursor += node.length + 1;
      return result.text;
    }
    if (Array.isArray(node)) {
      return node.map((item) => walk(item));
    }
    if (node !== null && typeof node === 'object') {
      const out = {};
      for (const [key, value] of Object.entries(node)) {
        out[key] = walk(value);
      }
      return out;
    }
    return node;
  }

  const redacted = walk(parsed);
  const indent = options.pretty === false ? 0 : 2;
  const serialized = `${JSON.stringify(redacted, null, indent)}\n`;

  return {
    output: Buffer.from(serialized, 'utf8'),
    contentType: 'application/json; charset=utf-8',
    findings,
  };
}
