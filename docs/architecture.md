# Architecture & Design

## Event-Driven Pipeline

```mermaid
flowchart LR
  Client["Uploader / Upstream Service"] -->|"PutObject (.txt, .md, .csv, .json, .pdf)"| RawS3["RawDocumentsBucket (S3, SSE-AES256)"]
  RawS3 -->|"s3:ObjectCreated:*"| Ingest["IngestFunction (Lambda)"]
  Ingest -->|"Validate ext/size + SendMessageBatch"| SQS["RedactionQueue (SQS)"]
  SQS -->|"maxReceiveCount: 3"| DLQ["RedactionDeadLetterQueue (SQS DLQ)"]
  DLQ -->|"Alarm threshold >= 1"| CW["CloudWatch Alarm"]
  SQS -->|"BatchSize 10, ReportBatchItemFailures"| Worker["RedactWorkerFunction (Lambda)"]
  Worker -->|"GetObject"| RawS3
  Worker -->|"PutObject (redacted/)"| RedactedS3["RedactedDocumentsBucket (S3, Versioned)"]
  Worker -->|"PutObject (audits/*.audit.json)"| RedactedS3
  Worker -->|"PutItem (metadata & counts only)"| DDB["AuditTable (DynamoDB, TTL)"]
```

## Components

1. **Ingest Lambda (`src/handlers/ingest.js`)**
   - Triggered asynchronously by S3 `ObjectCreated` events.
   - Filters out unsupported extensions, empty/folder marker keys, objects over `MAX_DOCUMENT_BYTES`, and configured output prefixes (`redacted/`, `audits/`) to avoid recursive loops.
   - URL-decodes S3 object keys (including `+` → space) and enqueues validated jobs via `SendMessageBatch` in chunks of 10.

2. **Redaction Worker Lambda (`src/handlers/redact-worker.js`)**
   - Consumes SQS batches with `FunctionResponseTypes: [ReportBatchItemFailures]`, so a single malformed or missing object retries independently instead of poisoning the full batch.
   - Processes messages inside each batch using bounded concurrency (`mapWithConcurrency`, controlled by `REDACT_CONCURRENCY`).
   - Dispatches to format-specific handlers (`txt`, `md`, `csv`, `json`, `pdf`), writes both the redacted output and a JSON audit report in parallel to S3 (`AES256` server-side encryption), and records a PII-free audit item in DynamoDB with configurable TTL.

3. **Core Redaction Engine (`src/core/`)**
   - `patterns.js`: Combines a SIMD-friendly `indexOf('@')` anchored email scanner with precompiled, lookbehind-free, module-level RegExp objects reused via `lastIndex = 0` — avoiding V8 backtracking overhead, named capture group allocations, and per-call `new RegExp` compilation.
   - Validators reject false positives using zero-allocation charCode arithmetic before masking:
     - **Credit cards**: Luhn checksum over character codes (13–19 digits).
     - **SSN**: SSA invalid area (`000`, `666`, `900–999`), group (`00`), and serial (`0000`) filters, plus optional labeled raw 9-digit SSN matching (guarded by a fast `/\d{9}/` check).
     - **IPv4**: dotted-quad `0..255` integer checks with leading-zero rejection and sentence-period boundary handling (matches `203.0.113.42.` while rejecting `1.2.3.4.5`).
     - **DOB**: calendar validity including leap years (`1900..current year`), with optional `requireDobLabel` mode to leave unrelated dates untouched.
   - `masker.js`: Supports four strategies — `tag` (`[SSN]`), `partial` (`***-**-6789`), `full` (`***-**-****`), and `hash` (salted HMAC-SHA256 truncated token).
   - `redactor.js`: Deterministic overlap resolution (earliest start, longest span, type priority), newline-aligned chunking for large text documents, and `mapWithConcurrency`.
   - `audit.js`: Records counts by type, offsets, byte sizes, elapsed ms, and SHA-256 digests — never raw matched PII strings.

4. **Format Handlers (`src/formats/`)**
   - `text.js`: UTF-8 plain text and Markdown.
   - `csv.js`: RFC-4180 aware parser/serializer that preserves headers, quotes, embedded commas, and newlines while redacting cell values.
   - `json.js`: Recursive string-value traversal preserving keys, numbers, booleans, and nulls.
   - `pdf.js`: Serverless text extraction via `unpdf` followed by clean WinAnsi-safe rebuilt PDF output via `pdf-lib` with original author/title/subject/keyword metadata stripped.

> **PDF Limitation**: Text-based PDFs are extracted and rebuilt into clean redacted PDF pages. Scanned/image-only PDFs require an OCR stage (such as Amazon Textract) prior to ingestion.

## Security & Least Privilege

- Both S3 buckets enable `BlockPublicAccess` and `AES256` server-side encryption; the raw bucket expires source uploads after 30 days via lifecycle policy, and the redacted bucket enables versioning.
- IAM policies follow least privilege: `IngestFunction` only holds `SQSSendMessagePolicy`; `RedactWorkerFunction` only holds read access on `RawDocumentsBucket`, write access on `RedactedDocumentsBucket`, and write access on `AuditTable`.
- Audit artifacts and structured error logs omit raw PII payloads.
- For `hash` mode in production, supply `REDACTION_HMAC_SECRET` via AWS Secrets Manager or SSM Parameter Store rather than plaintext template defaults.

## Benchmarking Methodology

`benchmarks/benchmark.js` generates a deterministic synthetic corpus (`generate-corpus.js`, Mulberry32 seed) mixing valid PII across all six categories with numeric noise (invalid Luhn tracking IDs, invalid SSNs, out-of-range IPv4 octets). After V8 JIT warm-up, it verifies **exact detection count parity** between the naive baseline engine and the optimized engine, then reports two separate measurements:

1. **CPU Regex Only**: Multi-pass per-call `new RegExp` baseline vs. `indexOf('@')` anchored email scanning + precompiled lookbehind-free regexes + zero-allocation charCode validators.
2. **Async Pipeline**: Sequential 1-in-flight baseline vs. optimized engine with bounded concurrent worker execution (`mapWithConcurrency`) across simulated async I/O latency.
