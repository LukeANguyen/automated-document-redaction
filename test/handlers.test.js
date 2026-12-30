import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createIngestHandler } from '../src/handlers/ingest.js';
import { createRedactWorkerHandler } from '../src/handlers/redact-worker.js';

function makeConfig(overrides = {}) {
  return {
    awsRegion: 'us-west-2',
    rawBucket: 'raw-bucket',
    redactedBucket: 'redacted-bucket',
    redactedPrefix: 'redacted/',
    auditPrefix: 'audits/',
    queueUrl: 'https://sqs.us-west-2.amazonaws.com/123456789012/redaction',
    auditTableName: 'audit-table',
    hmacSecret: '',
    maskingMode: 'tag',
    concurrency: 2,
    maxDocumentBytes: 1024 * 1024,
    auditTtlDays: 90,
    requireDobLabel: false,
    ...overrides,
  };
}

describe('ingest Lambda handler', () => {
  it('filters unsupported/output objects and enqueues valid uploads to SQS', async () => {
    const sent = [];
    const sqsClient = {
      async send(cmd) {
        sent.push(cmd.input);
        return {
          Successful: cmd.input.Entries.map((e) => ({ Id: e.Id, MessageId: `m-${e.Id}` })),
          Failed: [],
        };
      },
    };

    const handler = createIngestHandler({ sqsClient, config: makeConfig() });
    const res = await handler({
      Records: [
        { s3: { bucket: { name: 'raw-bucket' }, object: { key: 'intake/file+one.txt', size: 120 } } },
        { s3: { bucket: { name: 'raw-bucket' }, object: { key: 'redacted/already.txt', size: 120 } } },
        { s3: { bucket: { name: 'raw-bucket' }, object: { key: 'uploads/photo.jpg', size: 500 } } },
        { s3: { bucket: { name: 'raw-bucket' }, object: { key: 'uploads/huge.pdf', size: 5_000_000 } } },
      ],
    });

    assert.equal(res.received, 4);
    assert.equal(res.queued, 1);
    assert.equal(res.skipped.length, 3);
    assert.equal(sent.length, 1);
    const body = JSON.parse(sent[0].Entries[0].MessageBody);
    assert.equal(body.key, 'intake/file one.txt');
    assert.equal(body.format, 'txt');
  });
});

describe('redact worker Lambda handler', () => {
  it('redacts SQS messages, writes S3 + DynamoDB audit, and reports partial failures', async () => {
    const puts = [];
    const ddbItems = [];

    const s3Client = {
      async send(cmd) {
        if (cmd.constructor.name === 'GetObjectCommand') {
          if (cmd.input.Key === 'missing.txt') {
            throw new Error('NoSuchKey');
          }
          const payload = Buffer.from('Email: alex@example.org\nSSN: 123-45-6789\n', 'utf8');
          return {
            ContentType: 'text/plain',
            ContentLength: payload.byteLength,
            Body: {
              async transformToByteArray() {
                return payload;
              },
            },
          };
        }
        if (cmd.constructor.name === 'PutObjectCommand') {
          puts.push(cmd.input);
          return {};
        }
        throw new Error(`Unexpected S3 command: ${cmd.constructor.name}`);
      },
    };

    const docClient = {
      async send(cmd) {
        ddbItems.push(cmd.input.Item);
        return {};
      },
    };

    const handler = createRedactWorkerHandler({
      s3Client,
      docClient,
      config: makeConfig(),
    });

    const res = await handler({
      Records: [
        {
          messageId: 'msg-ok',
          body: JSON.stringify({
            jobId: 'job-1',
            bucket: 'raw-bucket',
            key: 'uploads/intake.txt',
            format: 'txt',
            maskingMode: 'tag',
          }),
        },
        {
          messageId: 'msg-fail',
          body: JSON.stringify({
            jobId: 'job-2',
            bucket: 'raw-bucket',
            key: 'missing.txt',
            format: 'txt',
          }),
        },
      ],
    });

    assert.equal(res.processed, 1);
    assert.equal(res.failed, 1);
    assert.deepEqual(res.batchItemFailures, [{ itemIdentifier: 'msg-fail' }]);

    assert.equal(puts.length, 2);
    const redactedPut = puts.find((p) => p.Key === 'redacted/uploads/intake.txt');
    const auditPut = puts.find((p) => p.Key === 'audits/uploads/intake.txt.audit.json');
    assert.ok(redactedPut);
    assert.ok(auditPut);
    assert.ok(redactedPut.Body.toString('utf8').includes('[EMAIL]'));
    assert.ok(!redactedPut.Body.toString('utf8').includes('123-45-6789'));
    assert.ok(!auditPut.Body.toString('utf8').includes('123-45-6789'));

    assert.equal(ddbItems.length, 1);
    assert.equal(ddbItems[0].totalRedactions, 2);
    assert.equal(ddbItems[0].documentId, 'job-1');
    assert.ok(!JSON.stringify(ddbItems[0]).includes('alex@example.org'));
  });
});
