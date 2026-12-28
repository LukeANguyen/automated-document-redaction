import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildAuditReport, sha256Hex } from '../src/core/audit.js';
import {
  detectPiiBaseline,
  detectPiiOptimized,
  mapWithConcurrency,
  redactText,
} from '../src/core/redactor.js';

const SAMPLE = [
  'SSN: 123-45-6789',
  'Raw SSN: 234567890',
  'Card: 4111-1111-1111-1111',
  'Bad card: 4111-1111-1111-1112',
  'Email: jordan.rivera@example.com',
  'Phone: (805) 555-0192',
  'IP: 203.0.113.42',
  'Invalid IP: 999.0.1.2',
  'DOB: 1994-07-19',
  'Order: ORD-2026-0049182736',
].join('\n');

describe('redactor engine', () => {
  it('detects and masks all core PII types while skipping false positives', () => {
    const { text, findings } = redactText(SAMPLE, { mode: 'tag' });
    assert.ok(!text.includes('123-45-6789'));
    assert.ok(!text.includes('234567890'));
    assert.ok(!text.includes('4111-1111-1111-1111'));
    assert.ok(!text.includes('jordan.rivera@example.com'));
    assert.ok(!text.includes('(805) 555-0192'));
    assert.ok(!text.includes('203.0.113.42'));
    assert.ok(!text.includes('1994-07-19'));

    // Non-PII / invalid candidates remain untouched
    assert.ok(text.includes('4111-1111-1111-1112'));
    assert.ok(text.includes('999.0.1.2'));
    assert.ok(text.includes('ORD-2026-0049182736'));
    assert.equal(findings.length, 7);
  });

  it('matches baseline and optimized detection counts on formatted PII', () => {
    const formatted =
      'Email alex@example.org, Phone 805-555-0144, SSN 123-45-6789, Card 4111 1111 1111 1111, IP 198.51.100.7, DOB July 19, 1994.';
    const base = detectPiiBaseline(formatted);
    const opt = detectPiiOptimized(formatted);
    assert.equal(opt.length, base.length);
    assert.deepEqual(
      opt.map((m) => ({ type: m.type, value: m.value })),
      base.map((m) => ({ type: m.type, value: m.value })),
    );
  });

  it('supports requireDobLabel option to preserve unlabeled dates', () => {
    const input = 'Invoice date: 2024-05-01. DOB: 1994-07-19.';
    const { text, findings } = redactText(input, { requireDobLabel: true });
    assert.ok(text.includes('2024-05-01'));
    assert.ok(!text.includes('1994-07-19'));
    assert.equal(findings.length, 1);
    assert.equal(findings[0].type, 'dob');
  });

  it('handles chunked redaction cleanly across large documents', () => {
    const block = 'Line item with email user@example.com and SSN 123-45-6789.\n';
    const big = block.repeat(40);
    const { text, findings } = redactText(big, { chunkSize: 256, chunkOverlap: 64 });
    assert.ok(!text.includes('user@example.com'));
    assert.ok(!text.includes('123-45-6789'));
    assert.equal(findings.length, 80);
  });

  it('builds audit reports with zero raw PII leaked', () => {
    const { text, findings } = redactText(SAMPLE);
    const report = buildAuditReport({
      documentId: 'doc-1',
      format: 'txt',
      maskingMode: 'tag',
      findings,
      inputBytes: Buffer.byteLength(SAMPLE),
      outputBytes: Buffer.byteLength(text),
      inputSha256: sha256Hex(SAMPLE),
      outputSha256: sha256Hex(text),
      processingMs: 1.25,
    });
    const serialized = JSON.stringify(report);
    assert.equal(report.totalRedactions, 7);
    assert.ok(!serialized.includes('123-45-6789'));
    assert.ok(!serialized.includes('jordan.rivera@example.com'));
    assert.ok(!serialized.includes('4111-1111-1111-1111'));
  });

  it('respects bounded concurrency while preserving output order', async () => {
    let active = 0;
    let peak = 0;
    const out = await mapWithConcurrency([1, 2, 3, 4, 5, 6], 2, async (n) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 15));
      active--;
      return n * 10;
    });
    assert.ok(peak <= 2);
    assert.deepEqual(out, [10, 20, 30, 40, 50, 60]);
  });
});
