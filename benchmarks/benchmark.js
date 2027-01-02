#!/usr/bin/env node
import { writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { mapWithConcurrency, redactText } from '../src/core/redactor.js';
import { generateCorpus } from './generate-corpus.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function pctReduction(baselineMs, optimizedMs) {
  if (baselineMs <= 0) return 0;
  return Number((((baselineMs - optimizedMs) / baselineMs) * 100).toFixed(2));
}

function measureCpu(docs, engine) {
  const start = performance.now();
  let totalFindings = 0;
  for (const doc of docs) {
    const res = redactText(doc.content, { engine, mode: 'tag' });
    totalFindings += res.findings.length;
  }
  return { ms: performance.now() - start, totalFindings };
}

async function measurePipeline(docs, { engine, concurrency, ioMs }) {
  const start = performance.now();
  let totalFindings = 0;
  await mapWithConcurrency(docs, concurrency, async (doc) => {
    // Simulate async S3 GET
    await sleep(ioMs / 2);
    const res = redactText(doc.content, { engine, mode: 'tag' });
    totalFindings += res.findings.length;
    // Simulate async S3 PUT + DynamoDB audit write
    await sleep(ioMs / 2);
  });
  return { ms: performance.now() - start, totalFindings };
}

async function main() {
  const { values } = parseArgs({
    options: {
      docs: { type: 'string', default: '200' },
      sections: { type: 'string', default: '12' },
      iterations: { type: 'string', default: '5' },
      'io-ms': { type: 'string', default: '6' },
      concurrency: { type: 'string', default: '4' },
      'no-write': { type: 'boolean', default: false },
    },
  });

  const docCount = Number.parseInt(values.docs, 10);
  const sectionsPerDoc = Number.parseInt(values.sections, 10);
  const iterations = Number.parseInt(values.iterations, 10);
  const ioMs = Number.parseFloat(values['io-ms']);
  const concurrency = Number.parseInt(values.concurrency, 10);

  const docs = generateCorpus({ count: docCount, sectionsPerDoc });
  const totalBytes = docs.reduce((sum, d) => sum + Buffer.byteLength(d.content, 'utf8'), 0);
  const totalMB = totalBytes / (1024 * 1024);

  // Warm up V8 JIT on a subset
  const warmup = docs.slice(0, Math.min(10, docs.length));
  measureCpu(warmup, 'baseline');
  measureCpu(warmup, 'optimized');

  const baselineRuns = [];
  const optimizedRuns = [];
  let baselineFindings = 0;
  let optimizedFindings = 0;

  for (let i = 0; i < iterations; i++) {
    const b = measureCpu(docs, 'baseline');
    const o = measureCpu(docs, 'optimized');
    baselineRuns.push(b.ms);
    optimizedRuns.push(o.ms);
    baselineFindings = b.totalFindings;
    optimizedFindings = o.totalFindings;
  }

  if (baselineFindings !== optimizedFindings) {
    throw new Error(
      `Parity mismatch: baseline detected ${baselineFindings} findings vs optimized ${optimizedFindings}`,
    );
  }

  const cpuBaselineMedian = median(baselineRuns);
  const cpuOptimizedMedian = median(optimizedRuns);

  // Async pipeline comparison using a smaller bounded slice so benchmark stays fast
  const pipelineDocs = docs.slice(0, Math.min(40, docs.length));
  const seqBaseline = await measurePipeline(pipelineDocs, {
    engine: 'baseline',
    concurrency: 1,
    ioMs,
  });
  const asyncOptimized = await measurePipeline(pipelineDocs, {
    engine: 'optimized',
    concurrency,
    ioMs,
  });

  const results = {
    generatedAt: new Date().toISOString(),
    environment: {
      nodeVersion: process.version,
      platform: `${os.platform()} ${os.arch()}`,
      cpuModel: os.cpus()[0]?.model || 'unknown',
      cpuCount: os.cpus().length,
    },
    corpus: {
      documents: docCount,
      sectionsPerDocument: sectionsPerDoc,
      totalBytes,
      totalMB: Number(totalMB.toFixed(3)),
      totalFindings: optimizedFindings,
      parityVerified: true,
    },
    cpuRegexBenchmark: {
      iterations,
      baselineMedianMs: Number(cpuBaselineMedian.toFixed(2)),
      optimizedMedianMs: Number(cpuOptimizedMedian.toFixed(2)),
      baselineDocsPerSec: Number((docCount / (cpuBaselineMedian / 1000)).toFixed(1)),
      optimizedDocsPerSec: Number((docCount / (cpuOptimizedMedian / 1000)).toFixed(1)),
      optimizedThroughputMBPerSec: Number((totalMB / (cpuOptimizedMedian / 1000)).toFixed(2)),
      timeReductionPct: pctReduction(cpuBaselineMedian, cpuOptimizedMedian),
      speedupFactor: Number((cpuBaselineMedian / cpuOptimizedMedian).toFixed(2)),
    },
    asyncPipelineBenchmark: {
      documents: pipelineDocs.length,
      simulatedIoMsPerDoc: ioMs,
      concurrency,
      sequentialBaselineMs: Number(seqBaseline.ms.toFixed(2)),
      asyncOptimizedMs: Number(asyncOptimized.ms.toFixed(2)),
      timeReductionPct: pctReduction(seqBaseline.ms, asyncOptimized.ms),
      speedupFactor: Number((seqBaseline.ms / asyncOptimized.ms).toFixed(2)),
    },
  };

  if (!values['no-write']) {
    const outPath = path.join(__dirname, 'results.json');
    await writeFile(outPath, `${JSON.stringify(results, null, 2)}\n`, 'utf8');
  }

  console.log('\n=== Automated Document Redaction Benchmark ===');
  console.log(
    `Node ${results.environment.nodeVersion} | ${results.environment.platform} | ${docCount} docs (${results.corpus.totalMB} MB) | ${optimizedFindings} PII items (parity OK)\n`,
  );
  console.log('| Benchmark | Baseline | Optimized | Time Reduction | Speedup |');
  console.log('| --- | ---: | ---: | ---: | ---: |');
  console.log(
    `| CPU Regex Only (median of ${iterations}) | ${results.cpuRegexBenchmark.baselineMedianMs} ms | ${results.cpuRegexBenchmark.optimizedMedianMs} ms | ${results.cpuRegexBenchmark.timeReductionPct}% | ${results.cpuRegexBenchmark.speedupFactor}x |`,
  );
  console.log(
    `| Async Pipeline (${pipelineDocs.length} docs, ${ioMs}ms I/O, conc=${concurrency}) | ${results.asyncPipelineBenchmark.sequentialBaselineMs} ms | ${results.asyncPipelineBenchmark.asyncOptimizedMs} ms | ${results.asyncPipelineBenchmark.timeReductionPct}% | ${results.asyncPipelineBenchmark.speedupFactor}x |`,
  );
  console.log('');
}

main().catch((err) => {
  console.error(`Benchmark failed: ${err.message}`);
  process.exit(1);
});
