import {
  DEFAULT_CHUNK_OVERLAP,
  DEFAULT_CHUNK_SIZE,
  DEFAULT_MASKING_MODE,
} from '../config/defaults.js';
import { maskValue } from './masker.js';
import {
  BASELINE_PATTERN_SPECS,
  LABELED_RAW_SSN_REGEX,
  OPTIMIZED_TYPE_ORDER,
  PRECOMPILED_PATTERNS,
  RAW_9_DIGITS_REGEX,
  hasDobLabelBefore,
  isDigitCode,
  isValidDob,
  isValidIpv4,
  isValidLuhn,
  isValidSsn,
  scanEmails,
} from './patterns.js';

const TYPE_PRIORITY = Object.freeze(
  Object.fromEntries(OPTIMIZED_TYPE_ORDER.map((type, idx) => [type, idx])),
);

/**
 * Resolves overlapping candidate matches deterministically:
 * earlier start wins; on ties, longer match wins; then higher type priority.
 * @param {Array<{ type: string, start: number, end: number, value: string }>} candidates
 */
export function resolveOverlaps(candidates) {
  if (candidates.length <= 1) return candidates;

  candidates.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    const lenDiff = b.end - b.start - (a.end - a.start);
    if (lenDiff !== 0) return lenDiff;
    return (TYPE_PRIORITY[a.type] ?? 99) - (TYPE_PRIORITY[b.type] ?? 99);
  });

  const resolved = [];
  let cursor = -1;
  for (let i = 0; i < candidates.length; i++) {
    const item = candidates[i];
    if (item.start >= cursor) {
      resolved.push(item);
      cursor = item.end;
    }
  }
  return resolved;
}

function hasDigitBoundary(text, start, end) {
  if (start > 0 && isDigitCode(text.charCodeAt(start - 1))) return false;
  if (end < text.length && isDigitCode(text.charCodeAt(end))) return false;
  return true;
}

function hasIpv4Boundary(text, start, end) {
  if (start > 0) {
    const prev = text.charCodeAt(start - 1);
    if (isDigitCode(prev)) return false;
    if (prev === 46 && start > 1 && isDigitCode(text.charCodeAt(start - 2))) {
      return false;
    }
  }
  if (end < text.length) {
    const next = text.charCodeAt(end);
    if (isDigitCode(next)) return false;
    if (next === 46 && end + 1 < text.length && isDigitCode(text.charCodeAt(end + 1))) {
      return false;
    }
  }
  return true;
}

function hasWordBoundaryBeforePlus(text, start) {
  if (start === 0) return true;
  const code = text.charCodeAt(start - 1);
  return !(
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95
  );
}

/**
 * Optimized PII detector combining:
 * - SIMD `indexOf('@')` anchored email scanning (zero regex backtracking)
 * - Precompiled, lookbehind-free, module-level RegExp objects reused via `lastIndex = 0`
 * - Zero-allocation charCode boundary and checksum validators
 * - Fast-path guard skipping raw 9-digit SSN scanning when no 9-digit runs exist
 *
 * @param {string} text
 * @param {{
 *   types?: readonly string[],
 *   requireDobLabel?: boolean,
 *   minDobYear?: number,
 *   maxDobYear?: number,
 *   includeLabeledRawSsn?: boolean,
 * }} [options]
 * @returns {Array<{ type: string, start: number, end: number, value: string }>}
 */
export function detectPiiOptimized(text, options = {}) {
  if (!text) return [];

  const types = options.types;
  const wantAll = !types;
  const candidates = [];
  let match;

  if (wantAll || types.includes('email')) {
    scanEmails(text, candidates);
  }

  if (wantAll || types.includes('credit_card')) {
    const re = PRECOMPILED_PATTERNS.credit_card;
    re.lastIndex = 0;
    while ((match = re.exec(text)) !== null) {
      const value = match[0];
      const start = match.index;
      const end = start + value.length;
      if (hasDigitBoundary(text, start, end) && isValidLuhn(value)) {
        candidates.push({ type: 'credit_card', start, end, value });
      }
    }
  }

  if (wantAll || types.includes('ssn')) {
    const re = PRECOMPILED_PATTERNS.ssn;
    re.lastIndex = 0;
    while ((match = re.exec(text)) !== null) {
      const value = match[0];
      const start = match.index;
      const end = start + value.length;
      if (hasDigitBoundary(text, start, end) && isValidSsn(value)) {
        candidates.push({ type: 'ssn', start, end, value });
      }
    }

    if (options.includeLabeledRawSsn !== false && RAW_9_DIGITS_REGEX.test(text)) {
      LABELED_RAW_SSN_REGEX.lastIndex = 0;
      while ((match = LABELED_RAW_SSN_REGEX.exec(text)) !== null) {
        const digits = match[1];
        if (!isValidSsn(digits)) continue;
        const start = match.index + match[0].length - digits.length;
        candidates.push({
          type: 'ssn',
          start,
          end: start + digits.length,
          value: digits,
        });
      }
    }
  }

  if (wantAll || types.includes('phone')) {
    const re = PRECOMPILED_PATTERNS.phone;
    re.lastIndex = 0;
    while ((match = re.exec(text)) !== null) {
      const value = match[0];
      const start = match.index;
      const end = start + value.length;
      if (value.charCodeAt(0) === 43 && !hasWordBoundaryBeforePlus(text, start)) {
        continue;
      }
      if (hasDigitBoundary(text, start, end)) {
        candidates.push({ type: 'phone', start, end, value });
      }
    }
  }

  if (wantAll || types.includes('ipv4')) {
    const re = PRECOMPILED_PATTERNS.ipv4;
    re.lastIndex = 0;
    while ((match = re.exec(text)) !== null) {
      const value = match[0];
      const start = match.index;
      const end = start + value.length;
      if (hasIpv4Boundary(text, start, end) && isValidIpv4(value)) {
        candidates.push({ type: 'ipv4', start, end, value });
      }
    }
  }

  if (wantAll || types.includes('dob')) {
    const re = PRECOMPILED_PATTERNS.dob;
    re.lastIndex = 0;
    const requireDobLabel = Boolean(options.requireDobLabel);
    const dobOpts =
      options.minDobYear !== undefined || options.maxDobYear !== undefined
        ? { minYear: options.minDobYear, maxYear: options.maxDobYear }
        : undefined;

    while ((match = re.exec(text)) !== null) {
      const value = match[0];
      const start = match.index;
      if (requireDobLabel && !hasDobLabelBefore(text, start)) continue;
      if (isValidDob(value, dobOpts)) {
        candidates.push({ type: 'dob', start, end: start + value.length, value });
      }
    }
  }

  return resolveOverlaps(candidates);
}

/**
 * Naive multi-pass baseline detector that compiles a new RegExp per entity type
 * on every call and scans the input repeatedly. Used for benchmark comparisons.
 *
 * @param {string} text
 * @param {{
 *   types?: readonly string[],
 *   requireDobLabel?: boolean,
 *   minDobYear?: number,
 *   maxDobYear?: number,
 * }} [options]
 */
export function detectPiiBaseline(text, options = {}) {
  if (!text) return [];

  const types = options.types ?? OPTIMIZED_TYPE_ORDER;
  const candidates = [];

  for (const spec of BASELINE_PATTERN_SPECS) {
    if (!types.includes(spec.type)) continue;
    const regex = new RegExp(spec.source, spec.flags);
    let match;
    while ((match = regex.exec(text)) !== null) {
      const value = match[0];
      const start = match.index;
      if (spec.type === 'dob' && options.requireDobLabel) {
        if (!hasDobLabelBefore(text, start)) continue;
      }
      const valid =
        spec.type === 'dob'
          ? spec.validate(value, {
              minYear: options.minDobYear,
              maxYear: options.maxDobYear,
            })
          : spec.validate(value);
      if (!valid) continue;
      candidates.push({
        type: spec.type,
        start,
        end: start + value.length,
        value,
      });
    }
  }

  return resolveOverlaps(candidates);
}

/**
 * Redacts PII occurrences within a plain string, returning the masked string
 * and non-sensitive finding metadata (no raw matched strings).
 *
 * @param {string} text
 * @param {{
 *   mode?: string,
 *   hmacSecret?: string,
 *   types?: readonly string[],
 *   requireDobLabel?: boolean,
 *   minDobYear?: number,
 *   maxDobYear?: number,
 *   engine?: 'optimized' | 'baseline',
 *   chunkSize?: number,
 *   chunkOverlap?: number,
 *   offsetBase?: number,
 * }} [options]
 */
export function redactText(text, options = {}) {
  if (!text) {
    return { text: '', findings: [] };
  }

  const mode = options.mode || DEFAULT_MASKING_MODE;
  const engine = options.engine || 'optimized';
  const offsetBase = options.offsetBase || 0;
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const chunkOverlap = options.chunkOverlap ?? DEFAULT_CHUNK_OVERLAP;

  if (engine === 'optimized' && text.length > chunkSize) {
    return redactChunked(text, { ...options, mode, chunkSize, chunkOverlap, offsetBase });
  }

  const matches =
    engine === 'baseline'
      ? detectPiiBaseline(text, options)
      : detectPiiOptimized(text, options);

  if (matches.length === 0) {
    return { text, findings: [] };
  }

  const parts = [];
  const findings = [];
  let cursor = 0;

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    if (m.start > cursor) {
      parts.push(text.slice(cursor, m.start));
    }
    parts.push(maskValue(m.type, m.value, { mode, hmacSecret: options.hmacSecret }));
    findings.push({
      type: m.type,
      start: offsetBase + m.start,
      end: offsetBase + m.end,
    });
    cursor = m.end;
  }

  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }

  return { text: parts.join(''), findings };
}

/**
 * Splits very large text into newline-aligned overlapping windows to keep
 * memory bounded and preserve boundary matches.
 */
function redactChunked(text, options) {
  const { chunkSize, chunkOverlap, offsetBase } = options;
  const segments = [];
  const allFindings = [];
  let pos = 0;

  while (pos < text.length) {
    let end = Math.min(text.length, pos + chunkSize);
    if (end < text.length) {
      const newlineIdx = text.lastIndexOf('\n', end);
      if (newlineIdx > pos + Math.floor(chunkSize / 2)) {
        end = newlineIdx + 1;
      } else {
        const spaceIdx = text.lastIndexOf(' ', end);
        if (spaceIdx > pos + Math.floor(chunkSize / 2)) {
          end = spaceIdx + 1;
        }
      }
    }

    const slice =
      end < text.length && !/\s/.test(text[end - 1])
        ? text.slice(pos, Math.min(text.length, end + chunkOverlap))
        : text.slice(pos, end);

    const effectiveEnd = slice.length > end - pos ? pos + slice.length : end;

    const result = redactText(slice, {
      ...options,
      chunkSize: Number.MAX_SAFE_INTEGER,
      offsetBase: offsetBase + pos,
    });
    segments.push(result.text);
    for (const f of result.findings) {
      allFindings.push(f);
    }
    pos = effectiveEnd;
  }

  return { text: segments.join(''), findings: allFindings };
}

/**
 * Executes async tasks over items with a bounded concurrency limit.
 * Preserves input order in the returned array.
 *
 * @template T, R
 * @param {readonly T[]} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<R>} worker
 * @returns {Promise<R[]>}
 */
export async function mapWithConcurrency(items, concurrency, worker) {
  const limit = Math.max(1, Math.min(concurrency || 1, items.length || 1));
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (true) {
      const current = nextIndex++;
      if (current >= items.length) break;
      results[current] = await worker(items[current], current);
    }
  }

  const runners = Array.from({ length: limit }, () => runWorker());
  await Promise.all(runners);
  return results;
}
