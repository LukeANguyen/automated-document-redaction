import { DEFAULT_MAX_DOB_YEAR, DEFAULT_MIN_DOB_YEAR } from '../config/defaults.js';

export const PII_TYPES = Object.freeze([
  'ssn',
  'credit_card',
  'email',
  'phone',
  'ipv4',
  'dob',
]);

const MONTH_MAP = Object.freeze({
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
});

const DAYS_IN_MONTH = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export function isDigitCode(code) {
  return code >= 48 && code <= 57;
}

function isLetterCode(code) {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isEmailLocalCode(code) {
  return (
    isLetterCode(code) ||
    isDigitCode(code) ||
    code === 46 || // .
    code === 95 || // _
    code === 37 || // %
    code === 43 || // +
    code === 45 // -
  );
}

function isEmailDomainCode(code) {
  return isLetterCode(code) || isDigitCode(code) || code === 46 || code === 45;
}

/**
 * Zero-allocation Luhn checksum validator using character codes.
 * Accepts formatted strings containing spaces or hyphens between digits.
 * @param {string} value
 * @returns {boolean}
 */
export function isValidLuhn(value) {
  let sum = 0;
  let digitCount = 0;
  let shouldDouble = false;

  for (let i = value.length - 1; i >= 0; i--) {
    const code = value.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      let digit = code - 48;
      if (shouldDouble) {
        digit *= 2;
        if (digit > 9) digit -= 9;
      }
      sum += digit;
      digitCount++;
      shouldDouble = !shouldDouble;
    } else if (code !== 32 && code !== 45) {
      return false;
    }
  }

  return digitCount >= 13 && digitCount <= 19 && sum % 10 === 0;
}

/**
 * Zero-allocation US SSN validator enforcing SSA allocation constraints.
 * Rejects area 000, 666, 900-999, group 00, and serial 0000.
 * @param {string} value
 * @returns {boolean}
 */
export function isValidSsn(value) {
  let area = 0;
  let group = 0;
  let serial = 0;
  let count = 0;

  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      const d = code - 48;
      if (count < 3) {
        area = area * 10 + d;
      } else if (count < 5) {
        group = group * 10 + d;
      } else if (count < 9) {
        serial = serial * 10 + d;
      }
      count++;
    } else if (code !== 45 && code !== 32) {
      return false;
    }
  }

  if (count !== 9) return false;
  if (area === 0 || area === 666 || area >= 900) return false;
  if (group === 0 || serial === 0) return false;
  return true;
}

/**
 * Zero-allocation dotted-quad IPv4 validator (each octet 0..255, no leading zeros unless "0").
 * @param {string} value
 * @returns {boolean}
 */
export function isValidIpv4(value) {
  let octets = 0;
  let num = 0;
  let len = 0;
  let firstCode = 0;

  for (let i = 0; i <= value.length; i++) {
    const code = i < value.length ? value.charCodeAt(i) : 46; // sentinel '.'
    if (code === 46) {
      if (len === 0 || len > 3) return false;
      if (len > 1 && firstCode === 48) return false;
      if (num > 255) return false;
      octets++;
      num = 0;
      len = 0;
      firstCode = 0;
    } else if (code >= 48 && code <= 57) {
      if (len === 0) firstCode = code;
      num = num * 10 + (code - 48);
      len++;
    } else {
      return false;
    }
  }

  return octets === 4;
}

const ISO_DOB_RE = /^(\d{4})[-/](\d{2})[-/](\d{2})$/;
const US_DOB_RE = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/;
const NAMED_DOB_RE = /^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/;

/**
 * Validates calendar dates for DOB patterns (including leap years).
 * @param {string} value
 * @param {{ minYear?: number, maxYear?: number }} [options]
 * @returns {boolean}
 */
export function isValidDob(value, options = {}) {
  const minYear = options.minYear ?? DEFAULT_MIN_DOB_YEAR;
  const maxYear = options.maxYear ?? DEFAULT_MAX_DOB_YEAR;

  let year;
  let month;
  let day;

  const firstCode = value.charCodeAt(0);
  if (firstCode >= 48 && firstCode <= 57) {
    // Fast path for ISO YYYY-MM-DD / YYYY/MM/DD
    const sep4 = value.charCodeAt(4);
    if (value.length === 10 && (sep4 === 45 || sep4 === 47)) {
      const m = ISO_DOB_RE.exec(value);
      if (!m) return false;
      year = Number(m[1]);
      month = Number(m[2]);
      day = Number(m[3]);
    } else {
      const m = US_DOB_RE.exec(value);
      if (!m) return false;
      month = Number(m[1]);
      day = Number(m[2]);
      year = Number(m[3]);
    }
  } else {
    const m = NAMED_DOB_RE.exec(value);
    if (!m) return false;
    month = MONTH_MAP[m[1].toLowerCase()];
    day = Number(m[2]);
    year = Number(m[3]);
  }

  if (!month || month < 1 || month > 12) return false;
  if (year < minYear || year > maxYear) return false;

  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const maxDay = month === 2 && isLeap ? 29 : DAYS_IN_MONTH[month];
  return day >= 1 && day <= maxDay;
}

/**
 * Fast anchored email scanner using `String.prototype.indexOf('@')` so V8 jumps
 * directly to `@` candidates instead of backtracking over every word.
 * @param {string} text
 * @param {Array<{ type: string, start: number, end: number, value: string }>} out
 */
export function scanEmails(text, out) {
  let pos = 0;
  const len = text.length;

  while ((pos = text.indexOf('@', pos)) !== -1) {
    let start = pos - 1;
    while (start >= 0 && isEmailLocalCode(text.charCodeAt(start))) start--;
    start++;

    let end = pos + 1;
    while (end < len && isEmailDomainCode(text.charCodeAt(end))) end++;

    // Trim trailing sentence punctuation dots (e.g. "user@example.com.")
    while (end > pos + 1 && text.charCodeAt(end - 1) === 46) end--;

    const localLen = pos - start;
    const domainLen = end - pos - 1;
    if (
      localLen >= 1 &&
      localLen <= 64 &&
      domainLen >= 4 &&
      domainLen <= 253 &&
      text.charCodeAt(start) !== 46 &&
      text.charCodeAt(pos + 1) !== 46
    ) {
      const lastDot = text.lastIndexOf('.', end - 1);
      const tldLen = end - lastDot - 1;
      if (lastDot > pos + 1 && tldLen >= 2 && tldLen <= 24) {
        let validTld = true;
        for (let i = lastDot + 1; i < end; i++) {
          if (!isLetterCode(text.charCodeAt(i))) {
            validTld = false;
            break;
          }
        }
        if (validTld) {
          out.push({
            type: 'email',
            start,
            end,
            value: text.slice(start, end),
          });
        }
      }
    }

    pos = end > pos ? end : pos + 1;
  }
}

/**
 * Naive multi-pass baseline pattern definitions compiled per invocation.
 * Retained for reproducible benchmarking comparisons against the optimized engine.
 */
export const BASELINE_PATTERN_SPECS = Object.freeze([
  {
    type: 'credit_card',
    source: '(?<!\\d)(?:\\d[ -]*?){13,19}(?!\\d)',
    flags: 'g',
    validate: isValidLuhn,
  },
  {
    type: 'ssn',
    source: '(?<!\\d)\\d{3}[ -]\\d{2}[ -]\\d{4}(?!\\d)',
    flags: 'g',
    validate: isValidSsn,
  },
  {
    type: 'email',
    source: '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}',
    flags: 'g',
    validate: () => true,
  },
  {
    type: 'phone',
    source:
      '(?:\\+?1[-.\\s]*)?(?:\\(\\d{3}\\)|\\d{3})[-.\\s]+\\d{3}[-.\\s]+\\d{4}|(?<!\\w)\\+\\d{10,15}(?!\\d)',
    flags: 'g',
    validate: () => true,
  },
  {
    type: 'ipv4',
    source: '(?<![\\d.])\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}(?!\\d|\\.\\d)',
    flags: 'g',
    validate: isValidIpv4,
  },
  {
    type: 'dob',
    source:
      '\\b(?:\\d{4}[-/]\\d{2}[-/]\\d{2}|\\d{1,2}[-/]\\d{1,2}[-/]\\d{4}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\s+\\d{1,2},?\\s+\\d{4})\\b',
    flags: 'gi',
    validate: isValidDob,
  },
]);

/**
 * Precompiled linear-time regexes without lookbehinds or named capture groups.
 * Boundary checks execute directly via charCode comparisons in JS.
 */
export const PRECOMPILED_PATTERNS = Object.freeze({
  credit_card: /\d{4}[- ]\d{4}[- ]\d{4}[- ]\d{1,7}|\d{4}[- ]\d{6}[- ]\d{5}|\d{13,19}/g,
  ssn: /\d{3}[- ]\d{2}[- ]\d{4}/g,
  phone: /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}|\+\d{10,15}\b/g,
  ipv4: /\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/g,
  dob: /\b(?:(?:19|20)\d{2}[-/]\d{2}[-/]\d{2}|\d{1,2}[-/]\d{1,2}[-/](?:19|20)\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+(?:19|20)\d{2})\b/g,
});

export const VALIDATORS = Object.freeze({
  credit_card: isValidLuhn,
  ssn: isValidSsn,
  email: () => true,
  phone: () => true,
  ipv4: isValidIpv4,
  dob: isValidDob,
});

export const OPTIMIZED_TYPE_ORDER = Object.freeze([
  'credit_card',
  'ssn',
  'email',
  'phone',
  'ipv4',
  'dob',
]);

/**
 * Precompiled pattern for unformatted 9-digit SSNs explicitly preceded by a label.
 */
export const LABELED_RAW_SSN_REGEX =
  /\b(?:ssn|social security(?:\s+number)?)\s*[:#=-]?\s*(\d{9})(?!\d)/gi;

export const RAW_9_DIGITS_REGEX = /\d{9}/;

const DOB_LABEL_BEFORE_REGEX =
  /\b(?:dob|d\.o\.b\.|date of birth|birth\s*date|birthdate|born(?:\s+on)?)\s*[:#=-]?\s*$/i;

/**
 * Checks whether a DOB candidate is immediately preceded by a DOB-related label.
 * @param {string} text
 * @param {number} index
 * @returns {boolean}
 */
export function hasDobLabelBefore(text, index) {
  const lookbackStart = Math.max(0, index - 32);
  const slice = text.slice(lookbackStart, index);
  return DOB_LABEL_BEFORE_REGEX.test(slice);
}
