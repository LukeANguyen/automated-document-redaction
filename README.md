# Automated Document Redaction

Cloud-native, event-driven platform built with **Node.js (ESM)**, **AWS Lambda**, **S3**, **SQS**, and **DynamoDB** to detect and mask sensitive PII across uploaded `.txt`, `.md`, `.csv`, `.json`, and `.pdf` documents while maintaining a PII-free audit trail.

## Architecture

```mermaid
flowchart LR
  U[Document Upload] --> Raw[(S3 Raw Bucket)]
  Raw -->|s3:ObjectCreated:*| Ingest[Ingest Lambda]
  Ingest -->|Batch enqueue| SQS[SQS Queue]
  SQS -->|Retry limit: 3| DLQ[SQS DLQ]
  SQS -->|ReportBatchItemFailures| Worker[Redact Worker Lambda]
  Worker -->|GetObject| Raw
  Worker -->|PutObject redacted/| Out[(S3 Redacted Bucket)]
  Worker -->|PutObject audits/| Out
  Worker -->|PutItem metadata only| DDB[(DynamoDB Audit Table)]
```

See [docs/architecture.md](docs/architecture.md) for IAM least-privilege boundaries, failure handling, and design notes.

## Features

- **Core PII detection with false-positive validation**
  - **SSN** (`XXX-XX-XXXX`, `XXX XX XXXX`, plus optional labeled raw 9-digit SSNs) validated against SSA invalid area/group/serial rules
  - **Credit cards** (13–19 digits, spaced or hyphenated) validated with a zero-allocation **Luhn checksum**
  - **Email addresses** detected via SIMD-friendly `indexOf('@')` anchored scanning (no backtracking regex overhead)
  - **Phone numbers** (US 10-digit formats and E.164 `+...`)
  - **IPv4 addresses** validated for `0..255` octets without leading zeros, handling trailing sentence punctuation
  - **Dates of birth** (ISO `YYYY-MM-DD`, US `MM/DD/YYYY`, and named month formats) with calendar & leap-year checks and optional `requireDobLabel` mode
- **Four configurable masking strategies**: `tag` (`[SSN]`), `partial` (`***-**-6789`), `full` (`***-**-****`), and `hash` (salted HMAC-SHA256 token)
- **Multi-format support**:
  - `.txt` and `.md` plain text / Markdown
  - `.csv` RFC-4180 aware cell redaction preserving headers, quotes, commas, and embedded newlines
  - `.json` recursive string-value traversal preserving structure, keys, numbers, booleans, and nulls
  - `.pdf` serverless text extraction (`unpdf`) and clean rebuilt PDF output (`pdf-lib`) with original document metadata stripped *(text-based PDFs; scanned/image PDFs require prior OCR)*
- **PII-free audit trail**: JSON audit artifacts in S3 and DynamoDB records store counts by type, character spans, byte counts, elapsed time, and SHA-256 digests — never raw PII
- **Asynchronous AWS pipeline (SAM template)**: S3 upload → Ingest Lambda → SQS (+ DLQ & CloudWatch alarm) → concurrent Redact Worker Lambda with `ReportBatchItemFailures`

## Quick Start (Local — No AWS Account Required)

Requires Node.js `>= 22`.

```bash
npm install
npm test
npm run lint
```

### CLI Usage

```bash
# Default typed tag masking
node src/cli/redact.js samples/sample-intake.txt -o /tmp/redacted.txt --audit /tmp/audit.json

# Partial masking (keeps minimal non-identifying suffix)
node src/cli/redact.js samples/sample-customers.csv -o /tmp/customers.redacted.csv --mode partial

# Deterministic HMAC hash masking
REDACTION_HMAC_SECRET="replace-me" node src/cli/redact.js samples/sample-record.json --mode hash

# Redact only dates preceded by a DOB label
node src/cli/redact.js samples/sample-intake.txt --require-dob-label
```

Options:
- `-o, --output <path>`: output path (defaults to `<name>.redacted.<ext>`)
- `--audit <path>`: write PII-free JSON audit report
- `--mode <mode>`: `tag` | `partial` | `full` | `hash` (default: `tag`)
- `--format <ext>`: override format detection (`txt` | `md` | `csv` | `json` | `pdf`)
- `--require-dob-label`: only redact DOB values preceded by an explicit DOB label
- `--hmac-secret <key>`: secret key for `hash` mode

## Benchmarks

Run the reproducible synthetic benchmark locally:

```bash
npm run benchmark
```

`benchmarks/benchmark.js` verifies **exact detection count parity** between the naive baseline (multi-pass per-call `new RegExp` with backtracking-prone email/lookbehind patterns) and the optimized engine (`indexOf('@')` anchored email scanner + precompiled lookbehind-free regexes + zero-allocation charCode validators).

Results recorded in [`benchmarks/results.json`](benchmarks/results.json) on **Node v24.16.0 (`win32 x64`, 200 synthetic docs / 0.924 MB / 14,400 PII items, parity verified)**:

| Benchmark | Baseline | Optimized | Time Reduction | Speedup |
| --- | ---: | ---: | ---: | ---: |
| CPU Regex Only (median of 5 runs) | 43.84 ms | 27.75 ms | **36.71%** | **1.58x** |
| Async Pipeline (40 docs, 6 ms simulated I/O, concurrency=4) | 1131.95 ms | 259.52 ms | **77.07%** | **4.36x** |

- CPU throughput (optimized): **7,207.7 docs/sec** (**33.3 MB/s**)
- CPU baseline: **4,562.1 docs/sec**
- Numbers vary by hardware, Node.js version, document mix, and live AWS S3/DynamoDB network latency.

## Deploying to AWS (SAM)

```bash
cp samconfig.toml.example samconfig.toml
sam build
sam deploy --guided
```

Upload any `.txt`, `.md`, `.csv`, `.json`, or `.pdf` file to `RawDocumentsBucketName` from the stack outputs; redacted documents land under `redacted/` and PII-free audit reports under `audits/` in `RedactedDocumentsBucketName`, with aggregate metadata written to `AuditTableName`.

## Project Layout

```text
src/
  config/defaults.js          Environment config and defaults
  core/patterns.js            Email scanner, precompiled regexes, charCode validators
  core/masker.js              tag / partial / full / hash masking strategies
  core/redactor.js            Engine orchestration, overlap resolution, chunking, concurrency
  core/audit.js               PII-free audit report builder and SHA-256 helpers
  formats/                    txt, md, csv, json, and pdf handlers + router
  aws/                        Lazy AWS SDK v3 clients, S3/SQS/DynamoDB helpers
  handlers/                   Ingest (S3) and RedactWorker (SQS) Lambda handlers
  cli/redact.js               Local CLI entrypoint
benchmarks/                   Deterministic synthetic corpus generator, benchmark, results
samples/                      Synthetic sample documents (.txt, .csv, .json)
test/                         Unit & integration tests using Node built-in test runner
template.yaml                 AWS SAM template (S3, SQS, DLQ, DynamoDB, Lambdas, Alarm)
docs/architecture.md          Architecture details, security notes, benchmark methodology
```

## License

MIT
