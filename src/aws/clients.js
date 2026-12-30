import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { SQSClient } from '@aws-sdk/client-sqs';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

const cache = {
  s3: new Map(),
  sqs: new Map(),
  ddb: new Map(),
};

/**
 * Lazy-initializes and caches an S3Client per region.
 * @param {string} region
 */
export function getS3Client(region) {
  if (!cache.s3.has(region)) {
    cache.s3.set(region, new S3Client({ region }));
  }
  return cache.s3.get(region);
}

/**
 * Lazy-initializes and caches an SQSClient per region.
 * @param {string} region
 */
export function getSqsClient(region) {
  if (!cache.sqs.has(region)) {
    cache.sqs.set(region, new SQSClient({ region }));
  }
  return cache.sqs.get(region);
}

/**
 * Lazy-initializes and caches a DynamoDBDocumentClient per region.
 * @param {string} region
 */
export function getDocClient(region) {
  if (!cache.ddb.has(region)) {
    const client = new DynamoDBClient({ region });
    cache.ddb.set(
      region,
      DynamoDBDocumentClient.from(client, {
        marshallOptions: { removeUndefinedValues: true },
      }),
    );
  }
  return cache.ddb.get(region);
}
