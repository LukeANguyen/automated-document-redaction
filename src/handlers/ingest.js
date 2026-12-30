import { randomUUID } from 'node:crypto';
import { getSqsClient } from '../aws/clients.js';
import { enqueueJobs } from '../aws/queue.js';
import { decodeS3Key } from '../aws/s3-store.js';
import { loadConfig } from '../config/defaults.js';
import { resolveFormat } from '../formats/index.js';

/**
 * Creates the S3 ingest Lambda handler with optional dependency injection for tests.
 * Validates uploaded objects, skips unsupported extensions and output prefixes to
 * prevent recursive loops, and fans out asynchronous jobs to SQS.
 *
 * @param {{ sqsClient?: any, config?: ReturnType<typeof loadConfig> }} [deps]
 */
export function createIngestHandler(deps = {}) {
  return async function ingestHandler(event) {
    const config = deps.config || loadConfig();
    if (!config.queueUrl) {
      throw new Error('REDACTION_QUEUE_URL environment variable is required');
    }

    const sqs = deps.sqsClient || getSqsClient(config.awsRegion);
    const records = Array.isArray(event?.Records) ? event.Records : [];
    const jobs = [];
    const skipped = [];

    for (const record of records) {
      const bucket = record?.s3?.bucket?.name;
      const rawKey = record?.s3?.object?.key;
      const size = record?.s3?.object?.size ?? 0;

      if (!bucket || !rawKey) {
        skipped.push({ reason: 'missing_s3_metadata' });
        continue;
      }

      const key = decodeS3Key(rawKey);

      // Avoid infinite loops if same bucket holds outputs
      if (
        (config.redactedPrefix && key.startsWith(config.redactedPrefix)) ||
        (config.auditPrefix && key.startsWith(config.auditPrefix))
      ) {
        skipped.push({ key, reason: 'output_prefix' });
        continue;
      }

      // Skip S3 folder placeholder objects
      if (key.endsWith('/') || size === 0) {
        skipped.push({ key, reason: 'empty_or_folder' });
        continue;
      }

      if (size > config.maxDocumentBytes) {
        skipped.push({ key, reason: 'exceeds_size_limit', size });
        continue;
      }

      const format = resolveFormat({ key });
      if (!format) {
        skipped.push({ key, reason: 'unsupported_format' });
        continue;
      }

      jobs.push({
        jobId: randomUUID(),
        bucket,
        key,
        format,
        size,
        eTag: record?.s3?.object?.eTag || '',
        maskingMode: config.maskingMode,
        enqueuedAt: new Date().toISOString(),
      });
    }

    const enqueueResult = await enqueueJobs(sqs, config.queueUrl, jobs);
    if (enqueueResult.failed.length > 0) {
      throw new Error(
        `Failed to enqueue ${enqueueResult.failed.length} of ${jobs.length} redaction job(s)`,
      );
    }

    return {
      received: records.length,
      queued: enqueueResult.queued,
      skipped,
    };
  };
}

export const handler = createIngestHandler();
