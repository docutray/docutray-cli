# Document processing

This guide covers the full document processing workflow — from converting documents to structured data, to identifying document types, and handling asynchronous operations.

## Converting documents

The `convert` command extracts structured data from a document using a specified document type schema.

### Basic usage

```bash
# Convert a local file
docutray convert invoice.pdf --type electronic_invoice

# Convert from a URL
docutray convert https://example.com/doc.pdf --type electronic_invoice
```

### Synchronous vs asynchronous processing

By default, `convert` is synchronous: one request stays open until the result is ready, up to 5 minutes. CLI 0.9.0 and earlier wait only 60 seconds, and then send the document again up to 2 times, which can be billed each time.

```bash
docutray convert invoice.pdf --type electronic_invoice
# Waits and returns the extracted data as JSON
```

For documents of many pages, use `--async`. The command starts the conversion and asks for its status until it finishes:

```bash
docutray convert large-document.pdf --type electronic_invoice --async
# Status updates are emitted to stderr as JSON:
# {"conversionId":"conv_abc123","status":"ENQUEUED"}
# {"conversionId":"conv_abc123","status":"PROCESSING"}
# Final result is written to stdout
```

The status is `ENQUEUED`, `PROCESSING`, `SUCCESS` or `ERROR`. If it ends in `ERROR`, the full result is still written to stdout, the error goes to stderr and the exit code is `1`.

Document types that use the `multi_prompt` conversion mode are usually only available with `--async`: the synchronous `convert` can answer with a `400` error that says so.

### Timeouts

`--timeout` is how long `--async` waits, in seconds (300 by default). It has no effect without `--async`.

**A timeout does not cancel the conversion and does not avoid its cost.** Do not run `convert` again: it starts, and bills, a second conversion. Read the first one with its ID, which is in the error message and in the status updates:

```bash
docutray convert status conv_abc123
```

A synchronous `convert` has no ID to resume with. See [Timeouts, retries and billing](ai-agent-usage.md#timeouts-retries-and-billing) for the limits of every command and what is retried.

### Webhooks

Instead of polling, you can receive a notification when processing completes. Webhooks are configured per organization in DocuTray, not per request.

> `--webhook-url` on `convert` and `steps run` is deprecated and has no effect: the API never read it. Passing it prints a warning on stderr, and it will be removed in a future release.

### Attaching metadata

Attach custom metadata to a conversion for tracking purposes:

```bash
docutray convert invoice.pdf --type electronic_invoice --metadata '{"orderId":"ORD-123","source":"email"}'
```

Metadata is stored with the conversion result and included in webhook payloads.

## Splitting a file into documents

The `split` command finds where each document of a multi-document file starts and ends (a scanned bundle of invoices and receipts, a photo of three receipts) and tells you its type among the candidates you pass with `--types`. Pages that match none get the implicit type `otro`: do not pass it.

```bash
# Split a bundle among two candidate types (1 to 20 codes)
docutray split bundle.pdf --types factura,boleta

# Split, then crop every segment that is not "otro" and convert it with its type
docutray split bundle.pdf --types factura,boleta --extract

# Save every segment as its own file without converting it
docutray split photo.jpg --types boleta --output-dir crops

# Start the split and check it later
docutray split bundle.pdf --types factura --no-wait
docutray split status cm5vm9hx30001m5cgh0p9v8qa
```

The result has one **segment** per document: its `pages` (1-based, inclusive; two consecutive segments can share their border page), its `document_type` with `confidence_level`, and, in beta, its `regions` on each page with `flags.multiple_documents_on_page`. Split accepts a PDF up to 100 pages or a single-page image, and it is billed by the file's pages.

Split does not extract data. With `--extract`, the CLI crops each segment on your machine (the segment's pages, or each region with a 2 % margin when a page holds more than one document) and starts one conversion per segment (up to 4 at a time), which is billed by the pages of its crop and carries your `--metadata` plus `split_id` and `segment_index`. Each segment of the output then has a `crop` and a `conversion` with its `conversion_id`, `status`, `data`, `validation` and `error`. What failed shows in one of two places, and the other segments go on either way:

- **The conversion ran and failed, or timed out**: `conversion.status` is not `SUCCESS` (`ERROR`, or the last status seen before the timeout) and `conversion.error` says why; after a timeout, read it later with `docutray convert status <conversion_id>`.
- **The segment never reached a conversion** (it could not be cropped or saved, or the conversion could not start, for example a `402` quota error): the segment has its own `error` and no `conversion`. This includes a TIFF whose segment covers only part of the image, which cannot be cropped and is not converted: convert the TIFF to PNG or PDF before splitting.

The output keeps the `split_id` and every segment, and the command exits with code 1 if any segment failed.

```bash
docutray split bundle.pdf --types factura,boleta --extract --json > bundle.json
# Data of the conversions that succeeded
jq '.segments[] | select(.conversion.status == "SUCCESS") | {index, data: .conversion.data}' bundle.json
# Conversions that failed or timed out
jq '.segments[] | select(.conversion and .conversion.status != "SUCCESS") | {index, conversion_id: .conversion.conversion_id, status: .conversion.status, error: .conversion.error}' bundle.json
# Segments that never reached a conversion
jq '.segments[] | select(.error) | {index, error}' bundle.json
```

`--output-dir` writes the crops as `segment-<index>-<code>` with the crop's extension (`.pdf`, `.png`, or the original image's when a whole image is the segment).

With `--extract` or `--output-dir`, a URL source is downloaded first and the split is started with those bytes, so the crops always come from the file that was split. Its type comes from the response's `Content-Type`, or from the bytes when that header is generic (URLs such as `/files/123/download` or `?id=` have no extension). Because the file is uploaded, `--metadata` values must then be flat (strings, numbers, booleans or null), as with a local file.

`--timeout` (default 1800 s) bounds the split and each conversion: a 100-page split runs its calls one after another and can take over 25 minutes. **A timeout does not cancel the split.** Read it with `docutray split status <split_id>` (the error message names it); running `docutray split` again on the same file starts, and bills, a second split.

## Identifying documents

The `identify` command analyzes a document and returns the best-matching document type with a confidence score. By default it considers all published document types of your organization. Public platform types are only considered when you name them with `--types`. Drafts can only be named with a platform (admin) API key, and with such a key you must always pass `--types`.

```bash
docutray identify document.pdf
```

Output:

```json
{
  "document_type": {
    "code": "electronic_invoice",
    "name": "Electronic Invoice",
    "confidence": 0.95
  },
  "alternatives": [
    {
      "code": "receipt",
      "name": "Receipt",
      "confidence": 0.12
    }
  ]
}
```

### Restricting to specific types

Narrow identification to a known set of document types (skips listing the organization's types):

```bash
docutray identify document.pdf --types invoice,receipt,contract
```

### Table output

In a terminal, `identify` prints a table. Add `--json` to get JSON there too:

```
CODE                NAME                CONFIDENCE
──────────────────  ──────────────────  ──────────
electronic_invoice  Electronic Invoice  0.95
receipt             Receipt             0.12
```

### Asynchronous identification

`identify --async` polls for up to 5 minutes. That limit cannot be changed, and the CLI has no command to read the identification later.

## Processing steps

Steps are reusable processing pipelines configured in the DocuTray dashboard.

### Running a step

```bash
# Run a step and wait for results
docutray steps run extract-fields invoice.pdf

# Run a step on a URL
docutray steps run extract-fields https://example.com/doc.pdf
```

The command waits up to 5 minutes, and that limit cannot be changed. It writes the status updates to stderr. If the execution ends in `ERROR`, the full result is still written to stdout, the error goes to stderr and the exit code is `1`.

After a timeout the step keeps running: read it with `docutray steps status` and the ID in the error message. For steps that take longer, start them with `--no-wait`.

### Async step execution

Start a step and return immediately:

```bash
docutray steps run extract-fields invoice.pdf --no-wait
```

Output:

```json
{
  "id": "exec_abc123",
  "status": "ENQUEUED",
  "step_id": "extract-fields",
  "step_name": "Extract fields"
}
```

Then check the status later:

```bash
docutray steps status exec_abc123
```

`steps status` exits with `0` whenever it can read the execution, even if it failed: check its `status` field (`ENQUEUED`, `PROCESSING`, `SUCCESS` or `ERROR`). The [AI agent guide](ai-agent-usage.md#async-processing-with-status-polling) has a polling loop.

## Common workflows

### Identify then convert

```bash
# Identify the document type, then convert using the detected type
TYPE=$(docutray identify document.pdf | jq -re '.document_type.code') || exit 1
docutray convert document.pdf --type "$TYPE"
```

### Batch processing

```bash
# Process all PDFs in a directory
mkdir -p results
for file in documents/*.pdf; do
  echo "Processing: $file" >&2
  docutray convert "$file" --type electronic_invoice --async > "results/$(basename "$file" .pdf).json" \
    || echo "Failed: $file" >&2
done
```

A failed file does not stop the others. Its conversion ID and its error are on stderr: after a timeout, read the conversion with `docutray convert status` instead of running the batch again, which bills every file again.

### Error handling in scripts

```bash
if result=$(docutray convert invoice.pdf --type electronic_invoice 2>/dev/null); then
  echo "$result" | jq '.data'
else
  echo "Conversion failed" >&2
  exit 1
fi
```

## Output format

When stdout is piped, every command writes one JSON document to it. In a terminal the output is human-friendly; add `--json` to force JSON. Errors are written to stderr as JSON with an `error` field:

```json
{
  "error": "Document type not found: invalid-type",
  "status": 404
}
```

Exit codes:
- `0` — success
- `1` — the command failed, or the conversion, identification or step ended in `ERROR` (details on stderr)
- `2` — unknown flag or invalid flag value (plain text on stderr)

`types rules test` has [its own codes](document-types.md#testing-rules-without-saving-them).
