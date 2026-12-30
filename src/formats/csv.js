import { redactText } from '../core/redactor.js';

/**
 * Parses RFC-4180 CSV content into rows of cells while preserving quoting rules.
 * @param {string} input
 * @returns {string[][]}
 */
export function parseCsv(input) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      if (input[i + 1] === '\n') i++;
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (inQuotes) {
    throw new Error('Malformed CSV: unterminated quoted field');
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows;
}

/**
 * Serializes rows back to RFC-4180 CSV using the specified line ending.
 * @param {string[][]} rows
 * @param {string} [eol]
 */
export function stringifyCsv(rows, eol = '\n') {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          const str = String(cell);
          if (/[",\r\n]/.test(str)) {
            return `"${str.replace(/"/g, '""')}"`;
          }
          return str;
        })
        .join(','),
    )
    .join(eol);
}

/**
 * Redacts CSV content cell-by-cell while preserving headers, quotes, commas,
 * and embedded newlines.
 *
 * @param {Buffer | string} input
 * @param {object} [options]
 */
export function redactCsv(input, options = {}) {
  const raw = Buffer.isBuffer(input) ? input.toString('utf8') : String(input);
  if (!raw) {
    return {
      output: Buffer.alloc(0),
      contentType: 'text/csv; charset=utf-8',
      findings: [],
    };
  }

  const hasTrailingNewline = raw.endsWith('\n') || raw.endsWith('\r');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const rows = parseCsv(raw);
  const findings = [];
  let offset = 0;

  const redactedRows = rows.map((row, rowIndex) =>
    row.map((cell) => {
      // Preserve header row verbatim when rowIndex === 0 and header mode isn't overridden
      if (rowIndex === 0 && options.redactHeaders !== true) {
        offset += cell.length + 1;
        return cell;
      }
      const result = redactText(cell, { ...options, offsetBase: offset });
      for (const f of result.findings) {
        findings.push(f);
      }
      offset += cell.length + 1;
      return result.text;
    }),
  );

  let serialized = stringifyCsv(redactedRows, eol);
  if (hasTrailingNewline) {
    serialized += eol;
  }

  return {
    output: Buffer.from(serialized, 'utf8'),
    contentType: 'text/csv; charset=utf-8',
    findings,
  };
}
