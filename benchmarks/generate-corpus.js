/**
 * Deterministic PRNG (Mulberry32) so benchmark corpora are reproducible
 * across machines and commits.
 * @param {number} seed
 */
function createRng(seed = 20260115) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

function pick(rng, list) {
  return list[Math.floor(rng() * list.length)];
}

function generateSsn(rng) {
  let area = randomInt(rng, 1, 899);
  if (area === 666) area = 667;
  const group = randomInt(rng, 1, 99);
  const serial = randomInt(rng, 1, 9999);
  const sep = rng() < 0.8 ? '-' : ' ';
  return `${String(area).padStart(3, '0')}${sep}${String(group).padStart(2, '0')}${sep}${String(serial).padStart(4, '0')}`;
}

function generateLuhnCard(rng) {
  const digits = [4];
  for (let i = 1; i < 15; i++) {
    digits.push(randomInt(rng, 0, 9));
  }
  let sum = 0;
  let shouldDouble = true;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits[i];
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  const check = (10 - (sum % 10)) % 10;
  digits.push(check);
  const sep = rng() < 0.65 ? '-' : ' ';
  return [
    digits.slice(0, 4).join(''),
    digits.slice(4, 8).join(''),
    digits.slice(8, 12).join(''),
    digits.slice(12, 16).join(''),
  ].join(sep);
}

function generateInvalidCard(rng) {
  const digits = [];
  for (let i = 0; i < 16; i++) digits.push(randomInt(rng, 0, 9));
  // Ensure checksum is invalid by shifting last digit if accidentally Luhn-valid
  const candidate = digits.join('');
  let sum = 0;
  let dbl = false;
  for (let i = 15; i >= 0; i--) {
    let d = Number(candidate[i]);
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  if (sum % 10 === 0) {
    digits[15] = (digits[15] + 1) % 10;
  }
  return [
    digits.slice(0, 4).join(''),
    digits.slice(4, 8).join(''),
    digits.slice(8, 12).join(''),
    digits.slice(12, 16).join(''),
  ].join('-');
}

const FIRST_NAMES = ['jordan', 'alex', 'samira', 'devon', 'morgan', 'casey', 'taylor', 'riley'];
const LAST_NAMES = ['rivera', 'kim', 'patel', 'nguyen', 'chen', 'brooks', 'martinez', 'clark'];
const DOMAINS = ['example.com', 'example.org', 'example.net'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function generateEmail(rng) {
  return `${pick(rng, FIRST_NAMES)}.${pick(rng, LAST_NAMES)}${randomInt(rng, 1, 999)}@${pick(rng, DOMAINS)}`;
}

function generatePhone(rng) {
  const area = randomInt(rng, 200, 989);
  const line = String(randomInt(rng, 100, 199)).padStart(4, '0');
  const style = randomInt(rng, 0, 2);
  if (style === 0) return `(${area}) 555-${line}`;
  if (style === 1) return `${area}-555-${line}`;
  return `+1 ${area}.555.${line}`;
}

function generateIpv4(rng) {
  const prefix = pick(rng, ['192.0.2', '198.51.100', '203.0.113']);
  return `${prefix}.${randomInt(rng, 1, 254)}`;
}

function generateDob(rng) {
  const year = randomInt(rng, 1950, 2006);
  const month = randomInt(rng, 1, 12);
  const day = randomInt(rng, 1, 28);
  const style = randomInt(rng, 0, 2);
  if (style === 0) {
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  if (style === 1) {
    return `${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')}/${year}`;
  }
  return `${MONTHS[month - 1]} ${day}, ${year}`;
}

const NOISE_PARAGRAPHS = [
  'Summary: Standard account verification record generated during routine quarterly compliance review.',
  'Processing Note: All uploaded artifacts undergo encrypted storage at rest, checksum auditing, and lifecycle expiration policies.',
  'System Context: Distributed ingestion decouples uploads from worker execution through SQS visibility timeouts and dead-letter retry queues.',
  'Audit Policy: Reports retain aggregate redaction counts, character span offsets, and SHA-256 digests with zero raw sensitive payloads.',
];

/**
 * Generates an array of deterministic synthetic documents containing PII plus
 * non-PII numeric noise (invalid SSNs, non-Luhn 16-digit IDs, out-of-range octets).
 *
 * @param {{ count?: number, sectionsPerDoc?: number, seed?: number }} [options]
 */
export function generateCorpus(options = {}) {
  const count = options.count ?? 200;
  const sectionsPerDoc = options.sectionsPerDoc ?? 12;
  const rng = createRng(options.seed ?? 20260115);

  const docs = [];
  for (let i = 0; i < count; i++) {
    const lines = [`Document #${i + 1} — Synthetic Intake Batch`, ''];
    for (let s = 0; s < sectionsPerDoc; s++) {
      lines.push(pick(rng, NOISE_PARAGRAPHS));
      lines.push(
        `Applicant ${s + 1}: Email ${generateEmail(rng)}, Phone ${generatePhone(rng)}, ` +
          `DOB ${generateDob(rng)}, SSN ${generateSsn(rng)}, Card ${generateLuhnCard(rng)}, ` +
          `Portal IP ${generateIpv4(rng)}.`,
      );
      lines.push(
        `Reference metadata: Tracking ${generateInvalidCard(rng)}, InvalidSSN 000-00-0000, ` +
          `Build 999.999.999.999, Ticket TKT-${randomInt(rng, 100000, 999999)}-${randomInt(rng, 10, 99)}.`,
      );
      lines.push('');
    }
    docs.push({
      id: `doc-${String(i + 1).padStart(4, '0')}.txt`,
      content: lines.join('\n'),
    });
  }
  return docs;
}
