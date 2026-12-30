import { redactText } from '../core/redactor.js';

/**
 * Redacts UTF-8 plain text or Markdown buffers.
 * @param {Buffer | string} input
 * @param {object} [options]
 */
export function redactPlainText(input, options = {}) {
  const content = Buffer.isBuffer(input) ? input.toString('utf8') : String(input);
  const { text, findings } = redactText(content, options);
  return {
    output: Buffer.from(text, 'utf8'),
    contentType: options.format === 'md' ? 'text/markdown; charset=utf-8' : 'text/plain; charset=utf-8',
    findings,
  };
}
