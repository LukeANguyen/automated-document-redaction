import { SendMessageBatchCommand } from '@aws-sdk/client-sqs';

const SQS_MAX_BATCH_SIZE = 10;

/**
 * Enqueues document redaction jobs to SQS in batches of up to 10 messages.
 *
 * @param {import('@aws-sdk/client-sqs').SQSClient} sqs
 * @param {string} queueUrl
 * @param {Array<object>} jobs
 * @returns {Promise<{ queued: number, failed: Array<{ id: string, code?: string, message?: string }> }>}
 */
export async function enqueueJobs(sqs, queueUrl, jobs) {
  if (!jobs.length) {
    return { queued: 0, failed: [] };
  }

  let queued = 0;
  const failed = [];

  for (let offset = 0; offset < jobs.length; offset += SQS_MAX_BATCH_SIZE) {
    const slice = jobs.slice(offset, offset + SQS_MAX_BATCH_SIZE);
    const entries = slice.map((job, idx) => ({
      Id: String(offset + idx),
      MessageBody: JSON.stringify(job),
    }));

    const response = await sqs.send(
      new SendMessageBatchCommand({
        QueueUrl: queueUrl,
        Entries: entries,
      }),
    );

    queued += response.Successful?.length || 0;
    if (response.Failed?.length) {
      for (const err of response.Failed) {
        failed.push({
          id: err.Id,
          code: err.Code,
          message: err.Message,
        });
      }
    }
  }

  return { queued, failed };
}
