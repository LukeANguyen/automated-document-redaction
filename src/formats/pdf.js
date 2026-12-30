import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { extractText } from 'unpdf';
import { redactText } from '../core/redactor.js';

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 48;
const FONT_SIZE = 10;
const LINE_HEIGHT = 14;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const LINES_PER_PAGE = Math.floor((PAGE_HEIGHT - MARGIN * 2) / LINE_HEIGHT);

/**
 * Normalizes extracted text so pdf-lib's StandardFonts.Helvetica (WinAnsi)
 * never throws on stray Unicode glyphs (smart quotes, em-dashes, etc.).
 * @param {string} line
 */
function sanitizeForWinAnsi(line) {
  return line
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    .replace(/\t/g, '  ')
    // Keep printable ASCII + Latin-1 range supported by WinAnsi encoding
    .replace(/[^\x20-\x7E\xA1-\xFF]/g, '?');
}

/**
 * Word-wraps a single paragraph line so it fits within `maxWidth`.
 * @param {string} text
 * @param {import('pdf-lib').PDFFont} font
 * @param {number} fontSize
 * @param {number} maxWidth
 */
function wrapLine(text, font, fontSize, maxWidth) {
  if (!text) return [''];
  const words = text.split(' ');
  const wrapped = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
      continue;
    }

    if (current) {
      wrapped.push(current);
      current = '';
    }

    if (font.widthOfTextAtSize(word, fontSize) <= maxWidth) {
      current = word;
    } else {
      // Hard-wrap extraordinarily long unbroken tokens
      let chunk = '';
      for (const ch of word) {
        const next = chunk + ch;
        if (chunk && font.widthOfTextAtSize(next, fontSize) > maxWidth) {
          wrapped.push(chunk);
          chunk = ch;
        } else {
          chunk = next;
        }
      }
      current = chunk;
    }
  }

  if (current) wrapped.push(current);
  return wrapped;
}

/**
 * Extracts text page-by-page from a text-based PDF, masks detected PII, and
 * emits a clean rebuilt PDF with original document metadata stripped.
 *
 * Note: Scanned/image-only PDFs require OCR prior to ingestion.
 *
 * @param {Buffer | Uint8Array} input
 * @param {object} [options]
 */
export async function redactPdf(input, options = {}) {
  const sourceBytes =
    input instanceof Uint8Array
      ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
      : new Uint8Array(Buffer.from(input));

  const extracted = await extractText(sourceBytes, { mergePages: false });
  const pages = Array.isArray(extracted.text) ? extracted.text : [String(extracted.text || '')];

  const outDoc = await PDFDocument.create();
  outDoc.setTitle('Redacted Document');
  outDoc.setAuthor('');
  outDoc.setSubject('');
  outDoc.setKeywords([]);
  outDoc.setCreator('automated-document-redaction');
  outDoc.setProducer('automated-document-redaction');

  const font = await outDoc.embedFont(StandardFonts.Helvetica);
  const findings = [];
  let offsetBase = 0;

  for (let p = 0; p < pages.length; p++) {
    const pageText = pages[p] || '';
    const { text: redactedPageText, findings: pageFindings } = redactText(pageText, {
      ...options,
      offsetBase,
    });
    offsetBase += pageText.length + 1;
    for (const f of pageFindings) {
      findings.push(f);
    }

    const rawLines = redactedPageText.split(/\r?\n/);
    const visualLines = [];
    for (const rawLine of rawLines) {
      const safe = sanitizeForWinAnsi(rawLine);
      visualLines.push(...wrapLine(safe, font, FONT_SIZE, CONTENT_WIDTH));
    }

    if (visualLines.length === 0) {
      outDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      continue;
    }

    for (let i = 0; i < visualLines.length; i += LINES_PER_PAGE) {
      const slice = visualLines.slice(i, i + LINES_PER_PAGE);
      const page = outDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      let y = PAGE_HEIGHT - MARGIN;
      for (const line of slice) {
        if (line.length > 0) {
          page.drawText(line, {
            x: MARGIN,
            y,
            size: FONT_SIZE,
            font,
            color: rgb(0.08, 0.08, 0.08),
          });
        }
        y -= LINE_HEIGHT;
      }
    }
  }

  if (outDoc.getPageCount() === 0) {
    outDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  }

  const saved = await outDoc.save();
  return {
    output: Buffer.from(saved),
    contentType: 'application/pdf',
    findings,
  };
}
