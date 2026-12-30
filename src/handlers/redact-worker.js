import { performance } from 'node:perf_hooks';
import { writeAuditRecord } from '../aws/audit-store.js';
import { getDocClient, getS3Client } from '../aws/clients.js';
import {
  buildOutputKeys,
  getObjectBuffer,
  putObjectBuffer,
} from '../aws/s3-store.js';
import { loadConfig } from '../config/defaults.js';
import { buildAuditReport, sha256Hex } from '../core/audit.js';
import { mapWithConcurrency } from '../core/redactor.js';
import { redactDocument, resolveFormat } from '../formats/index.js';

/**
 * Creates the SQS-triggered redaction worker Lambda handler.
 * Supports partial batch failure reporting (`ReportBatchItemFailures`) and
 * bounded concurrent processing across messages inside each batch invocation.
 *
 * @param {{
 *   s3Client?: any,
 *   docClient?: any,
 *   config?: ReturnType<typeof loadConfig>,
 * }} [deps]
 */
export function createRedactWorkerHandler(deps = {}) {
  return async function redactWorkerHandler(event) {
    const config = deps.config || loadConfig();
    if (!config.redactedBucket) {
      throw new Error('REDACTED_BUCKET environment variable is required');
    }

    const s3 = deps.s3Client || getS3Client(config.awsRegion);
    const docClient =
      deps.docClient || (config.auditTableName ? getDocClient(config.awsRegion) : null);

    const records = Array.isArray(event?.Records) ? event.Records : [];
    const batchItemFailures = [];

    const outcomes = await mapWithConcurrency(
      records,
      config.concurrency,
      async (record) => {
        try {
          const job = JSON.parse(record.body);
          const startedAt = performance.now();

          const { buffer, contentType } = await getObjectBuffer(s3, {
            bucket: job.bucket,
            key: job.key,
          });

          if (buffer.byteLength > config.maxDocumentBytes) {
            throw new Error(
              `Document exceeds max size limit (${buffer.byteLength} > ${config.maxDocumentBytes})`,
            );
          }

          const format = resolveFormat({
            key: job.key,
            contentType,
            format: job.format,
          });
          if (!format) {
            throw new Error(`Unsupported document format for key: ${job.key}`);
          }

          const maskingMode = job.maskingMode || config.maskingMode;
          const redacted = await redactDocument(buffer, {
            format,
            mode: maskingMode,
            hmacSecret: config.hmacSecret,
            requireDobLabel: config.requireDobLabel,
          });

          const processingMs = performance.now() - startedAt;
          const documentId = job.jobId || sha256Hex(`${job.bucket}/${job.key}`).slice(0, 16);
          const report = buildAuditReport({
            documentId,
            format: redacted.format,
            maskingMode,
            findings: redacted.findings,
            inputBytes: buffer.byteLength,
            outputBytes: redacted.output.byteLength,
            inputSha256: sha256Hex(buffer),
            outputSha256: sha256Hex(redacted.output),
            processingMs,
          });

          const { redactedKey, auditKey } = buildOutputKeys(job.key, {
            redactedPrefix: config.redactedPrefix,
            auditPrefix: config.auditPrefix,
          });

          await Promise.all([
            putObjectBuffer(s3, {
              bucket: config.redactedBucket,
              key: redactedKey,
              body: redacted.output,
              contentType: redacted.contentType,
              metadata: {
                'document-id': documentId,
                'masking-mode': maskingMode,
                'total-redactions': String(report.totalRedactions),
              },
            }),
            putObjectBuffer(s3, {
              bucket: config.redactedBucket,
              key: auditKey,
              body: `${JSON.stringify(report, null, 2)}\n`,
              contentType: 'application/json; charset=utf-8',
              metadata: {
                'document-id': documentId,
              },
            }),
          ]);

          if (docClient && config.auditTableName) {
            await writeAuditRecord(docClient, config.auditTableName, report, {
              sourceBucket: job.bucket,
              sourceKey: job.key,
              redactedBucket: config.redactedBucket,
              redactedKey,
              auditKey,
              ttlDays: config.auditTtlDays,
            });
          }

          return {
            status: 'ok',
            documentId,
            redactedKey,
            auditKey,
            totalRedactions: report.totalRedactions,
          };
        } catch (err) {
          console.error(
            JSON.stringify({
              level: 'error',
              message: 'Failed to redact SQS record',
              messageId: record?.messageId || 'unknown',
              error: err instanceof Error ? err.message : String(err),
            }),
          );
          batchItemFailures.push({ itemIdentifier: record.messageId });
          return { status: 'failed', messageId: record.messageId };
        }
      },
    );

    return {
      processed: outcomes.filter((o) => o.status === 'ok').length,
      failed: batchItemFailures.length,
      batchItemFailures,
    };
  };
}

export const handler = createRedactWorkerHandler();
