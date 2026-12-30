import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, '../src/cli/redact.js');
const SAMPLE_TXT = path.resolve(__dirname, '../samples/sample-intake.txt');

describe('doc-redact CLI', () => {
  it('redacts a sample text file and writes a PII-free audit JSON', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'doc-redact-test-'));
    try {
      const outPath = path.join(tmpDir, 'out.txt');
      const auditPath = path.join(tmpDir, 'audit.json');

      const { stdout } = await execFileAsync(process.execPath, [
        CLI_PATH,
        SAMPLE_TXT,
        '-o',
        outPath,
        '--audit',
        auditPath,
        '--mode',
        'tag',
      ]);

      const summary = JSON.parse(stdout);
      assert.ok(summary.totalRedactions >= 6);

      const redacted = await readFile(outPath, 'utf8');
      assert.ok(!redacted.includes('123-45-6789'));
      assert.ok(!redacted.includes('jordan.rivera@example.com'));
      assert.ok(redacted.includes('[SSN]'));

      const auditRaw = await readFile(auditPath, 'utf8');
      assert.ok(!auditRaw.includes('123-45-6789'));
      assert.ok(!auditRaw.includes('4111-1111-1111-1111'));
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
