export const SUPPORTED_EXTENSIONS = Object.freeze([
  '.txt',
  '.md',
  '.csv',
  '.json',
  '.pdf',
]);

export const DEFAULT_MASKING_MODE = 'tag';

export const DEFAULT_CONCURRENCY = 4;

export const DEFAULT_CHUNK_SIZE = 128 * 1024;
export const DEFAULT_CHUNK_OVERLAP = 128;

export const DEFAULT_MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

export const DEFAULT_MAX_DOB_YEAR = new Date().getUTCFullYear();
export const DEFAULT_MIN_DOB_YEAR = 1900;

export const DEFAULT_ENGINE_VERSION = '1.0.0';

/**
 * Resolve runtime configuration from environment variables with safe defaults.
 * @param {NodeJS.ProcessEnv} [env]
 */
export function loadConfig(env = process.env) {
  const concurrency = parsePositiveInt(env.REDACT_CONCURRENCY, DEFAULT_CONCURRENCY);
  const maxDocumentBytes = parsePositiveInt(
    env.MAX_DOCUMENT_BYTES,
    DEFAULT_MAX_DOCUMENT_BYTES,
  );
  const auditTtlDays = parsePositiveInt(env.AUDIT_TTL_DAYS, 90);
  const maskingMode = normalizeMaskingMode(env.MASKING_MODE);

  return {
    awsRegion: env.AWS_REGION || env.AWS_DEFAULT_REGION || 'us-west-2',
    rawBucket: env.RAW_BUCKET || '',
    redactedBucket: env.REDACTED_BUCKET || '',
    redactedPrefix: normalizePrefix(env.REDACTED_PREFIX ?? 'redacted/'),
    auditPrefix: normalizePrefix(env.AUDIT_PREFIX ?? 'audits/'),
    queueUrl: env.REDACTION_QUEUE_URL || '',
    auditTableName: env.AUDIT_TABLE_NAME || '',
    hmacSecret: env.REDACTION_HMAC_SECRET || '',
    maskingMode,
    concurrency,
    maxDocumentBytes,
    auditTtlDays,
    requireDobLabel: env.REQUIRE_DOB_LABEL === 'true',
  };
}

function parsePositiveInt(value, fallback) {
  if (value === undefined || value === '') return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function normalizeMaskingMode(value) {
  const allowed = new Set(['tag', 'partial', 'full', 'hash']);
  const candidate = String(value || DEFAULT_MASKING_MODE).toLowerCase();
  return allowed.has(candidate) ? candidate : DEFAULT_MASKING_MODE;
}

function normalizePrefix(prefix) {
  const trimmed = String(prefix).replace(/^\/+/, '');
  if (!trimmed) return '';
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}
