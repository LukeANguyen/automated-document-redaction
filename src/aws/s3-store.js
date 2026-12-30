import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';

/**
 * Decodes an S3 event object key (URL-encoded with `+` for spaces).
 * @param {string} rawKey
 */
export function decodeS3Key(rawKey) {
  return decodeURIComponent(String(rawKey).replace(/\+/g, ' '));
}

/**
 * Downloads an S3 object into a Buffer along with key metadata.
 * @param {import('@aws-sdk/client-s3').S3Client} s3
 * @param {{ bucket: string, key: string }} target
 */
export async function getObjectBuffer(s3, { bucket, key }) {
  const response = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const bytes = await response.Body.transformToByteArray();
  return {
    buffer: Buffer.from(bytes),
    contentType: response.ContentType || '',
    contentLength: response.ContentLength ?? bytes.byteLength,
    etag: response.ETag || '',
    metadata: response.Metadata || {},
  };
}

/**
 * Uploads a redacted document or JSON audit artifact to S3 with AES-256 SSE.
 * @param {import('@aws-sdk/client-s3').S3Client} s3
 * @param {{
 *   bucket: string,
 *   key: string,
 *   body: Buffer | string,
 *   contentType: string,
 *   metadata?: Record<string, string>,
 * }} params
 */
export async function putObjectBuffer(s3, { bucket, key, body, contentType, metadata }) {
  const buffer = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: buffer,
      ContentType: contentType,
      ServerSideEncryption: 'AES256',
      Metadata: metadata,
    }),
  );
  return { bucket, key, bytes: buffer.byteLength };
}

/**
 * Builds deterministic output S3 keys for redacted artifacts and audit reports.
 * @param {string} sourceKey
 * @param {{ redactedPrefix: string, auditPrefix: string }} prefixes
 */
export function buildOutputKeys(sourceKey, { redactedPrefix, auditPrefix }) {
  const cleanKey = sourceKey.replace(/^\/+/, '');
  return {
    redactedKey: `${redactedPrefix}${cleanKey}`,
    auditKey: `${auditPrefix}${cleanKey}.audit.json`,
  };
}
