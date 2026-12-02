## Why

The DocuTray API ships split (docutray/docutray#1360, #1362): it finds where each document of a multi-document file starts and ends, with its type among the caller's candidates and, in beta, its regions on each page. Split does not extract data, so the useful flow from a terminal or an agent is split → crop each segment → convert it. The Node SDK now exposes `client.split` and the `docutray/split` crop helper (docutray/docutray#1364); the CLI has no way to use them.

## What Changes

- New command `docutray split <source> --types a,b`: starts a split by local file or URL, waits by default (`--no-wait`, `--timeout`), accepts `--metadata`, prints the segments (table in a TTY, JSON when piped). A `FAILED` split exits 1 with its error; a timeout points to `split status`.
- `--extract`: crops every segment that is not `otro` on the client with `cropSegment()` and converts it with its document type (`convert.runAsync` + `wait`), adding `crop` and `conversion` to each segment of the output; exits 1 if a conversion fails. `--output-dir` saves the crops. A URL source is downloaded once to crop it.
- New command `docutray split status <split-id>`.
- New topic `split`; `pdf-lib` and `pdfjs-dist` become dependencies (the optional peers of `docutray/split`), loaded only when cropping.

## Capabilities

### New Capabilities

- `split-command`: the `split` and `split status` commands.

### Modified Capabilities

None.

## Impact

- **Code**: `src/commands/split.ts`, `src/commands/split/status.ts`, `package.json` (topic, dependencies).
- **Dependency**: needs a `docutray` (Node SDK) release with split; `package.json` keeps `docutray ^0.2.0` until it is published, then the range must be raised.
- **Tests**: `test/commands/split.test.ts` (real crop of a PDF built with pdf-lib, mocked API), help snapshot.
- **Docs**: `docs/commands/split.md`, README command list, `docs/guides/document-processing.md`, CHANGELOG.
