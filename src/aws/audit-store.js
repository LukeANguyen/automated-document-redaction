import { PutCommand } from '@aws-sdk/lib-dynamodb';

/**
 * Persists a PII-free redaction audit summary to DynamoDB.
 * Stores aggregate counts, artifact references, and hashes only — never raw PII.
 *
 * @param {import('@aws-sdk/lib-dynamodb').DynamoDBDocumentClient} docClient
 * @param {string} tableName
 * @param {object} report
 * @param {{
 *   sourceBucket: string,
 *   sourceKey: string,
 *   redactedBucket: string,
 *   redactedKey: string,
 *   auditKey: string,
 *   ttlDays?: number,
 * }} refs
 */
export async function writeAuditRecord(docClient, tableName, report, refs) {
  const ttlSeconds = refs.ttlDays
    ? Math.floor(Date.now() / 1000) + refs.ttlDays * 86400
    : undefined;

  const item = {
    documentId: report.documentId,
    processedAt: report.timestamp,
    format: report.format,
    maskingMode: report.maskingMode,
    engineVersion: report.engineVersion,
    sourceBucket: refs.sourceBucket,
    sourceKey: refs.sourceKey,
    redactedBucket: refs.redactedBucket,
    redactedKey: refs.redactedKey,
    auditKey: refs.auditKey,
    inputBytes: report.inputBytes,
    outputBytes: report.outputBytes,
    inputSha256: report.inputSha256,
    outputSha256: report.outputSha256,
    totalRedactions: report.totalRedactions,
    countsByType: report.countsByType,
    processingMs: report.processingMs,
    ...(ttlSeconds !== undefined ? { expiresAt: ttlSeconds } : {}),
  };

  await docClient.send(
    new PutCommand({
      TableName: tableName,
      Item: item,
    }),
  );

  return item;
}
