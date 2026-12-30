#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { DEFAULT_MASKING_MODE } from '../config/defaults.js';
import { buildAuditReport, sha256Hex } from '../core/audit.js';
import { redactDocument, resolveFormat } from '../index.js';

function printHelp() {
  console.log(`Usage:
  doc-redact <input-file> [options]

Options:
  -o, --output <path>       Write redacted output to file (default: <name>.redacted.<ext>)
      --audit <path>        Write JSON audit report (PII-free) to file
      --mode <mode>         Masking mode: tag | partial | full | hash (default: ${DEFAULT_MASKING_MODE})
      --format <ext>        Override format detection (txt | md | csv | json | pdf)
      --require-dob-label   Only redact DOB dates preceded by a DOB label
      --hmac-secret <key>   Secret for hash mode (or set REDACTION_HMAC_SECRET)
  -h, --help                Show this help message
`);
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      output: { type: 'string', short: 'o' },
      audit: { type: 'string' },
      mode: { type: 'string', default: DEFAULT_MASKING_MODE },
      format: { type: 'string' },
      'require-dob-label': { type: 'boolean', default: false },
      'hmac-secret': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help || positionals.length === 0) {
    printHelp();
    process.exit(values.help ? 0 : 1);
  }

  const inputPath = path.resolve(positionals[0]);
  const format = resolveFormat({ key: inputPath, format: values.format });
  if (!format) {
    console.error(`Error: Unsupported document format for "${inputPath}"`);
    process.exit(1);
  }

  const parsed = path.parse(inputPath);
  const outputPath = values.output
    ? path.resolve(values.output)
    : path.join(parsed.dir, `${parsed.name}.redacted${parsed.ext}`);

  const inputBuffer = await readFile(inputPath);
  const startedAt = performance.now();
  const result = await redactDocument(inputBuffer, {
    format,
    mode: values.mode,
    hmacSecret: values['hmac-secret'] || process.env.REDACTION_HMAC_SECRET,
    requireDobLabel: values['require-dob-label'],
  });
  const processingMs = performance.now() - startedAt;

  await writeFile(outputPath, result.output);

  const report = buildAuditReport({
    documentId: parsed.base,
    format: result.format,
    maskingMode: values.mode,
    findings: result.findings,
    inputBytes: inputBuffer.byteLength,
    outputBytes: result.output.byteLength,
    inputSha256: sha256Hex(inputBuffer),
    outputSha256: sha256Hex(result.output),
    processingMs,
  });

  if (values.audit) {
    await writeFile(path.resolve(values.audit), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }

  console.log(
    JSON.stringify(
      {
        input: inputPath,
        output: outputPath,
        audit: values.audit ? path.resolve(values.audit) : null,
        totalRedactions: report.totalRedactions,
        countsByType: report.countsByType,
        processingMs: report.processingMs,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(`Redaction failed: ${err.message}`);
  process.exit(1);
});
