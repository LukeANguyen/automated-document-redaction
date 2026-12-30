import path from 'node:path';
import { SUPPORTED_EXTENSIONS } from '../config/defaults.js';
import { redactCsv } from './csv.js';
import { redactJson } from './json.js';
import { redactPdf } from './pdf.js';
import { redactPlainText } from './text.js';

const CONTENT_TYPE_TO_FORMAT = Object.freeze({
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/csv': 'csv',
  'application/csv': 'csv',
  'application/json': 'json',
  'application/pdf': 'pdf',
});

/**
 * Infers normalized format identifier from filename extension or MIME type.
 * Returns `null` if the document type is unsupported.
 *
 * @param {{ key?: string, contentType?: string, format?: string }} input
 * @returns {'txt' | 'md' | 'csv' | 'json' | 'pdf' | null}
 */
export function resolveFormat({ key = '', contentType = '', format = '' } = {}) {
  if (format) {
    const normalized = format.toLowerCase().replace(/^\./, '');
    if (SUPPORTED_EXTENSIONS.includes(`.${normalized}`)) {
      return /** @type {'txt' | 'md' | 'csv' | 'json' | 'pdf'} */ (normalized);
    }
    return null;
  }

  const ext = path.extname(key.split('?')[0]).toLowerCase();
  if (SUPPORTED_EXTENSIONS.includes(ext)) {
    return /** @type {'txt' | 'md' | 'csv' | 'json' | 'pdf'} */ (ext.slice(1));
  }

  if (contentType) {
    const mime = contentType.split(';')[0].trim().toLowerCase();
    return CONTENT_TYPE_TO_FORMAT[mime] || null;
  }

  return null;
}

/**
 * Dispatches a document buffer to the appropriate format-specific redactor.
 *
 * @param {Buffer | string} input
 * @param {{ format: string, mode?: string, hmacSecret?: string, [k: string]: any }} options
 */
export async function redactDocument(input, options) {
  const format = resolveFormat({ format: options?.format });
  if (!format) {
    throw new Error(
      `Unsupported document format: ${options?.format || 'unknown'}. Supported: ${SUPPORTED_EXTENSIONS.join(', ')}`,
    );
  }

  switch (format) {
    case 'txt':
    case 'md':
      return { ...redactPlainText(input, { ...options, format }), format };
    case 'csv':
      return { ...redactCsv(input, options), format };
    case 'json':
      return { ...redactJson(input, options), format };
    case 'pdf':
      return { ...(await redactPdf(input, options)), format };
    default:
      throw new Error(`Unsupported document format: ${format}`);
  }
}
