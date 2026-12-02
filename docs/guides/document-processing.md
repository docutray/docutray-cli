# Document processing

This guide covers the full document processing workflow — from converting documents to structured data, to identifying document types, and handling asynchronous operations.

## Converting documents

The `convert` command extracts structured data from a document using a specified document type schema.

### Basic usage

```bash
# Convert a local file
docutray convert invoice.pdf --type electronic-invoice

# Convert from a URL
docutray convert https://example.com/doc.pdf --type electronic-invoice
```

### Synchronous vs asynchronous processing

By default, `convert` processes synchronously — the command blocks until the result is ready:

```bash
docutray convert invoice.pdf --type electronic-invoice
# Waits and returns the extracted data as JSON
```

For long-running documents, use `--async` to enable polling with status updates:

```bash
docutray convert large-document.pdf --type electronic-invoice --async
# Status updates are emitted to stderr as JSON:
# {"status":"processing"}
# {"status":"processing"}
# Final result is written to stdout
```

If polling times out, the conversion keeps running on the server. Check it later with its conversion ID:

```bash
docutray convert status conv_abc123
```

### Webhooks

Instead of polling, you can receive a notification when processing completes. Webhooks are configured per organization in DocuTray, not per request.

> `--webhook-url` on `convert` and `steps run` is deprecated and has no effect: the API never read it. Passing it prints a warning on stderr, and it will be removed in the next minor release.

### Attaching metadata

Attach custom metadata to a conversion for tracking purposes:

```bash
docutray convert invoice.pdf --type electronic-invoice --metadata '{"orderId":"ORD-123","source":"email"}'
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

The `identify` command analyzes a document and returns the best-matching document type with a confidence score. By default it considers all document types of your organization, drafts included. Public platform types are only considered when you name them with `--types`, and with a platform (admin) API key you must always pass `--types`.

```bash
docutray identify document.pdf
```

Output:

```json
{
  "document_type": {
    "code": "electronic-invoice",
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

For human-readable output:

```bash
docutray identify document.pdf --table
```

```
code                name                confidence
------------------  ------------------  ----------
electronic-invoice  Electronic Invoice  0.95
receipt             Receipt             0.12
```

## Processing steps

Steps are reusable processing pipelines configured in the DocuTray dashboard.

### Running a step

```bash
# Run a step and wait for results
docutray steps run extract-fields invoice.pdf

# Run a step on a URL
docutray steps run extract-fields https://example.com/doc.pdf
```

### Async step execution

Start a step and return immediately:

```bash
docutray steps run extract-fields invoice.pdf --no-wait
```

Output:

```json
{
  "id": "exec_abc123",
  "status": "pending"
}
```

Then check the status later:

```bash
docutray steps status exec_abc123
```

## Common workflows

### Identify then convert

```bash
# Identify the document type, then convert using the detected type
TYPE=$(docutray identify document.pdf | jq -r '.document_type.code')
docutray convert document.pdf --type "$TYPE"
```

### Batch processing

```bash
# Process all PDFs in a directory
for file in documents/*.pdf; do
  echo "Processing: $file" >&2
  docutray convert "$file" --type electronic-invoice > "results/$(basename "$file" .pdf).json"
done
```

### Error handling in scripts

```bash
if result=$(docutray convert invoice.pdf --type electronic-invoice 2>/dev/null); then
  echo "$result" | jq '.extractedData'
else
  echo "Conversion failed" >&2
  exit 1
fi
```

## Output format

All commands output JSON to stdout by default. Errors are written to stderr as JSON with an `error` field:

```json
{
  "error": "Document type not found: invalid-type",
  "status": 404
}
```

Exit codes:
- `0` — success
- `1` — error (details on stderr)
