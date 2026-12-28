import { createHash } from 'node:crypto';
import { DEFAULT_ENGINE_VERSION } from '../config/defaults.js';

/**
 * Generates a PII-free SHA-256 fingerprint for a string.
 * @param {string | Buffer} content
 * @returns {string}
 */
export function sha256Hex(content) {
  return createHash('sha256').update(content).digest('hex');
}

/**
 * Builds a structured audit report containing counts, byte/character spans,
 * and SHA-256 content hashes — never raw PII text.
 *
 * @param {{
 *   documentId: string,
 *   format: string,
 *   maskingMode: string,
 *   findings: Array<{ type: string, start: number, end: number }>,
 *   inputBytes: number,
 *   outputBytes: number,
 *   inputSha256: string,
 *   outputSha256: string,
 *   processingMs: number,
 *   engineVersion?: string,
 *   includeFindings?: boolean,
 * }} params
 */
export function buildAuditReport(params) {
  const countsByType = {};
  for (const finding of params.findings) {
    countsByType[finding.type] = (countsByType[finding.type] || 0) + 1;
  }

  const report = {
    documentId: params.documentId,
    timestamp: new Date().toISOString(),
    engineVersion: params.engineVersion || DEFAULT_ENGINE_VERSION,
    format: params.format,
    maskingMode: params.maskingMode,
    inputBytes: params.inputBytes,
    outputBytes: params.outputBytes,
    inputSha256: params.inputSha256,
    outputSha256: params.outputSha256,
    totalRedactions: params.findings.length,
    countsByType,
    processingMs: Number(params.processingMs.toFixed(3)),
  };

  if (params.includeFindings !== false) {
    report.findings = params.findings.map((f) => ({
      type: f.type,
      start: f.start,
      end: f.end,
      length: f.end - f.start,
    }));
  }

  return report;
}
