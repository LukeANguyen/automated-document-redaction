import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_CONCURRENCY,
  DEFAULT_MASKING_MODE,
  SUPPORTED_EXTENSIONS,
  loadConfig,
} from '../src/config/defaults.js';

describe('loadConfig', () => {
  it('returns safe defaults when env is empty', () => {
    const cfg = loadConfig({});
    assert.equal(cfg.awsRegion, 'us-west-2');
    assert.equal(cfg.maskingMode, DEFAULT_MASKING_MODE);
    assert.equal(cfg.concurrency, DEFAULT_CONCURRENCY);
    assert.equal(cfg.redactedPrefix, 'redacted/');
    assert.equal(cfg.auditPrefix, 'audits/');
    assert.equal(cfg.requireDobLabel, false);
    assert.ok(SUPPORTED_EXTENSIONS.includes('.pdf'));
  });

  it('normalizes prefixes, modes, and numeric values', () => {
    const cfg = loadConfig({
      AWS_REGION: 'us-east-1',
      MASKING_MODE: 'PARTIAL',
      REDACT_CONCURRENCY: '8',
      REDACTED_PREFIX: '/out',
      AUDIT_PREFIX: 'logs/audits/',
      REQUIRE_DOB_LABEL: 'true',
      AUDIT_TTL_DAYS: '-5',
    });
    assert.equal(cfg.awsRegion, 'us-east-1');
    assert.equal(cfg.maskingMode, 'partial');
    assert.equal(cfg.concurrency, 8);
    assert.equal(cfg.redactedPrefix, 'out/');
    assert.equal(cfg.auditPrefix, 'logs/audits/');
    assert.equal(cfg.requireDobLabel, true);
    assert.equal(cfg.auditTtlDays, 90);
  });
});
