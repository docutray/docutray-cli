# Changelog

All notable changes to `@docutray/cli` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- After a `502` or `504` with a JSON body, the error of `convert`, `identify`, `split` and `steps run` keeps the warning that the server may still be processing the document and that sending it again can be billed again. It was only shown for other bodies, such as the HTML page of a proxy.

### Documentation

- The batch example of the AI agent guide explains that a log has no conversion ID when sending the document failed.

## [0.10.0] - 2026-12-23

### Changed

- Requires `docutray` (Node SDK) `^0.6.0`, which changes what is sent again and how long the CLI waits:
  - `convert`, `identify`, `split` and `steps run` send a document again by themselves only if the server did not start working on it: it could not connect, or the API answered `429` or `503`. After a timeout, a lost connection or a `500`, `502` or `504` they now fail at once. Before, they sent the document up to 2 more times, and each one could be billed. Scripts can see failures that a retry used to hide: check for the result before you send the document again.
  - `convert` and `identify` without `--async` wait up to 5 minutes instead of 60 seconds.
- **Exit code of failed documents**: `convert --async`, `identify --async` and `steps run` exit with code 1 when the processing ends in `ERROR` ([#52]). Before, they exited with 0. The full result is still written to stdout, and the error now goes to stderr. Scripts that use `set -e`, `&&` or `if` and relied on the 0 will now stop or take the other branch.
- `types create` and `types update` write a single JSON document to stdout when piped: the document type that the API returns, with its `codeType` and `id`. Before, a second document with only those two fields followed it, which broke `JSON.parse` and made `jq -r .codeType` print the code twice.
- `steps run` includes the `executionId` in its status updates on stderr, and writes one as soon as the execution starts. If the polling times out, the error names the ID and `docutray steps status`.

### Fixed

- `identify` without `--types` leaves out the draft document types of the organization. Before, a single draft made the API reject the whole request with a 403. If there are only drafts, the error says how to publish one.
- In a terminal, `types list` shows the total number of types and pages. It always showed one page, with the number of rows on screen.

### Documentation

- Guides and README: the result of a conversion is in `data` (not `extractedData`), the states are `ENQUEUED`, `PROCESSING`, `SUCCESS` and `ERROR`, and there is no `--table` flag. New explanations of the exit codes, timeouts, retries and billing, the prefix that organizations have in their document type codes, and drafts, which cannot be used to convert.
- The backup scripts for document types export every page and overwrite the previous backup.
- Example codes use underscores (`electronic_invoice`): the API does not accept hyphens in a code.
- The batch examples go on after a failed file, report it and keep its conversion ID. The polling loop of `steps status` prints the execution ID first, to resume with it if a status read fails.
- `--webhook-url`, deprecated and without effect, is still accepted in this version. The guide no longer says that the next minor release removes it.
- Every example of the README and the guides now runs in the tests, against a simulated API.
- `npm run docs:generate` works on Linux.

## [0.9.0] - 2026-12-07

### Changed

- Requires `docutray` (Node SDK) `^0.5.0`. `docutray types rules test` now always sends the validation mode as the `dryRun` query parameter: `dryRun=true` with the `{ data, dslRules }` envelope when `--rules` is given, `dryRun=false` with the data as the body otherwise, combined with `referenceDate` when `--reference-date` is given ([#62], [docutray/docutray#1438](https://github.com/docutray/docutray/issues/1438)). It no longer relies on the API detecting the mode from the body's shape, which is deprecated. Output and exit codes are unchanged.

### Fixed

- `docutray types rules test` without `--rules` validates a `--data` document whose only root keys are `data` and `dslRules` as a document, with the stored rules, instead of the API reading it as a dry-run of those rules ([#62]).

### Compatibility

- API deployments that predate [docutray/docutray#1443](https://github.com/docutray/docutray/pull/1443) ignore `dryRun`: `--rules` keeps working (the envelope is still detected by its shape), but a document shaped like `{ data, dslRules }` is still read as a dry-run there.

## [0.8.0] - 2026-12-04

### Added

- `docutray types rules test --reference-date YYYY-MM-DD`: fixes the date that `today` stands for in the DSL rules, with and without `--rules`, to reproduce a validation from another day or get a stable result in scripts and CI ([#59]). Without it the API uses the current UTC date. The API validates the format; its 400 is shown and the command exits 2. If the API does not apply the requested date (no `referenceDate` in the response, as on a deployment that predates it, or another date), the command prints no result and exits 2 with an error that says so. The human output shows the date used on a `Today:` line, and piped output carries the API's `referenceDate` ([docutray/docutray#1389](https://github.com/docutray/docutray/issues/1389)).

### Changed

- Requires `docutray` (Node SDK) `^0.4.0`, which adds `referenceDate` to the validation.

## [0.7.1] - 2026-12-02

### Fixed

- `docs/guides/document-processing.md`: with `split --extract`, a conversion that ran and failed (or timed out) shows as `conversion.status` other than `SUCCESS` with `conversion.error`, not as the segment's `error`, which is only for segments that never reached a conversion; `jq` examples use `.conversion.status`.

## [0.7.0] - 2026-12-02

### Added

- `docutray split <file|url> --types a,b`: split a file with several documents into typed segments (page ranges, document type among the candidates or `otro`, beta regions) ([docutray/docutray#1364](https://github.com/docutray/docutray/issues/1364)). Waits by default (`--no-wait` returns the `split_id`; `--timeout` bounds the polling, default 1800 s because a 100-page split can take over 25 minutes) and accepts `--metadata`. A timeout does not cancel the split: any error after it starts names the `split_id` and `docutray split status`.
- `docutray split --extract`: crops every segment that is not `otro` on this machine and converts it with its document type (up to 4 conversions at a time, each with the `--metadata` plus `split_id` and `segment_index`); each segment of the output gets its `crop` and `conversion`. With `--extract` or `--output-dir`, a URL source is downloaded first and split as a file, so the crops come from the same bytes (typed from the response's `Content-Type`, or from the bytes when it is generic, so URLs without an extension work); `--output-dir` and the crop library are checked before the split starts. A TIFF segment that cannot be cropped gets an `error` instead of converting the whole file. The exit code is set without cutting a large JSON output. A failing segment (crop, start of the conversion, or a conversion timeout, which keeps its `conversion_id`) gets an `error` and the rest go on; the output always keeps the `split_id` and every segment, and the command exits 1. `--output-dir` saves the crops as `segment-<index>-<code>.pdf` or `.png`.
- `docutray split status <split-id>`.
- Dependencies `pdf-lib` and `pdfjs-dist` (`~5.4`, the last line that supports Node 20), used by the crop of `docutray/split` from the Node SDK. Requires `docutray` (Node SDK) with split support.

### Changed

- `engines.node` is `>=20.16`, the minimum of `pdfjs-dist` 5.4.

## [0.6.0] - 2026-10-29

### Added

- `docutray convert status <conversion-id>`: status, data and validation of an asynchronous conversion.
- `docutray types rules get|set|test`: read, save and test the DSL rules of a document type. `test` exits with 0 for valid data, 1 for invalid data and 2 for any other error.
- `convert` shows the validation of the extracted data in a terminal, and errors in DSL rules show their line and column.

### Changed

- `identify` without `--types` considers every document type of the organization. Public types are only considered when `--types` names them.
- Requires `docutray` (Node SDK) `^0.2.0`.

### Deprecated

- `--webhook-url` on `convert` and `steps run`: it never had any effect. It is hidden and prints a warning.

### Fixed

- `steps status` shows the message of a failed execution in a terminal.
- Document types are found by code whatever page of the list they are on.

## [0.5.1] - 2026-10-15

### Fixed

- `login --oauth` without `--base-url` (and the OAuth option of the interactive `login`) now runs against production, or against `DOCUTRAY_BASE_URL` when it is set. Before, after a login with `--base-url`, a later login without the flag still authorized and created the API key against that earlier URL, then saved the key with the production URL, so the next command failed with 401 ([#46], [#49]). `--base-url` still wins, and it is still the only value saved in the config file.

### Documentation

- The authentication guide covers `login --oauth`, choosing the organization on the consent screen, switching organizations, `--base-url` for non-production deployments, SSH and remote containers, and a troubleshooting table for the OAuth errors ([#44], [#45]).
- API key examples in `--help`, the command reference, the README and the AI agent guide use a `<your-api-key>` placeholder instead of `dt_live_abc123`, a format no real key has and that `login` rejects ([#47], [#48]).

## [0.5.0] - 2026-10-14

### Fixed

- `login --oauth` (and the OAuth option of the interactive `login`) lets you choose the organization in the browser. Before, a user with several organizations was logged into an arbitrary one. The authorize request now asks for `scope=openid docutray:cli` and `prompt=consent`, so the DocuTray consent screen shows its organization selector on every login, with your active organization preselected. The server binds the token to the organization you choose, and the API key is created for it ([#42]).
- Errors redirected by the browser step keep the OAuth error code next to the server's description (`OAuth error (access_denied): …`), so agents can match on it. Control, bidi and zero-width characters in those messages are stripped.
- When the token, organizations or API key calls fail, `login` names the step and shows the server's message (`Failed to fetch organizations: <message>`, for example when you are no longer a member of the organization you chose) instead of the raw JSON body. The HTTP status stays in the output: `(401)` on a terminal, `"status": 401` in piped JSON.
- The OAuth callback ignores error redirects that don't carry this login's `state`, so another local process or web page can't abort the login or choose the message shown. An error redirect that arrives while the browser is still opening no longer crashes the CLI with a stack trace.
- The interactive `login` menu waits 180 seconds for the browser, the same as `login --oauth` (it was 120).

### Notes

- Requires a DocuTray deployment that supports the `docutray:cli` scope (app.docutray.com does). Against an older deployment, OAuth login fails with `OAuth error (invalid_scope): The following scopes are invalid: docutray:cli` and a hint to use `login --api-key` (with `--base-url` when you logged in against a custom URL), which keeps working.

## [0.4.1] - 2026-10-03

### Fixed

- `login` accepts unprefixed API keys generated by the dashboard, allowing users to save a key for their chosen organization ([#38], [#39]). OAuth and legacy `dt` keys remain supported. Empty, short, and malformed input is still rejected before saving configuration.
- API key validation errors no longer include fragments of the supplied credential. Successful login continues to mask the key.

## [0.4.0] - 2026-08-11

### Added

- `types create --conversion-spec <file|json>` and `types update --conversion-spec <file|json>` ([#36]) set a document type's **conversion spec** — the mapping from extracted JSON to CSV/Excel columns used by tray export. The value can be an inline spec, a file holding a bare spec (`{"columns": [...]}` or `{"sheets": [...]}`), or a full `types export` payload, from which the `conversionSpec` is extracted.
- `types update --no-conversion-spec` clears the stored spec (sends `conversionSpec: null`). Mutually exclusive with `--conversion-spec`.
- `types create --schema <export.json>` now carries over the `conversionSpec` embedded in a `types export` payload, completing the export → create round-trip started in 0.3.2. An explicit `--conversion-spec` takes precedence. `types update --schema` deliberately does *not* carry it: an update only touches the fields you name.
- `types get` shows an `Export spec` summary line (`2 sheets, 14 columns` / `5 columns` / `(none)`). JSON output is unchanged — the field already travelled verbatim.

### Changed

- Bumped the `docutray` SDK to `^0.1.5`, which types `conversionSpec` on `DocumentType`, `DocumentTypeCreateParams` and `DocumentTypeUpdateParams` and exports the `ConversionSpec` family plus the `isMultiSheetConversionSpec()` type guard.

### Notes

- Requires a DocuTray API deployment that supports `conversionSpec` on document types. Against an older deployment the field is accepted and silently ignored — run `docutray types get <code>` to confirm the spec was stored.
- Spec shape validation is intentionally minimal (an object with `columns` or `sheets`) and applies only to values you type. A spec embedded in an export payload is forwarded verbatim, so a shape this CLI doesn't recognize still round-trips; the API validates it and is the source of truth.

## [0.3.2] - 2026-05-07

### Fixed

- `types export` → `types create` round-trip works without `jq` ([#34], [#35]). `parseSchema` detects full `DocumentType` payloads (the shape produced by `types export` / `types get`) and unwraps the inner `jsonSchema` automatically. Raw JSON Schema input keeps working unchanged.
- `types get` / `types export` include `jsonSchema` again ([#32], [#33]). It was previously stripped from the output, breaking export-as-backup and round-trip flows.

### Changed

- Bumped the `docutray` SDK to `^0.1.4` (adds `conversionMode` to `DocumentType`, exports the `ConversionMode` type) and removed the `unknown` casts in `types create` / `types update`.

## [0.3.1] - 2026-05-06

### Security

- Redact `pageOptions` from JSON output to prevent the `apiKey` from leaking on `docutray types list --json` (or when piped) ([#31]). The SDK's `Page` instance carried the API client — and its `apiKey` — as a serializable property; the CLI now passes only `{data, pagination}` and applies a `JSON.stringify` replacer as defense in depth.

  **If you ran `types list` with non-interactive output (`--json` or piped) on 0.3.0 or earlier, rotate your API key.**

## [0.3.0] - 2026-05-05

### Added

- `--oauth` flag on `docutray login` ([#29]). Drives the OAuth flow regardless of TTY state, so AI coding agents and CI runners can authenticate: the CLI prints `Open this URL to authorize: <url>` to stderr, opens the browser, waits for the callback, and persists the API key — without the agent ever seeing the secret.
- `--no-browser` suppresses opening the browser automatically (SSH / headless runners). The URL still goes to stderr.
- `--timeout <seconds>` controls how long the CLI waits for the callback (default 180s).

### Fixed

- API key format validation on `docutray login`, `docutray login --api-key …` and `echo … | docutray login`. Keys that don't match the real format (`dt` + 20 or more URL-safe base64 characters) are rejected. Closes the 0.2.1 bug where `echo "2" | docutray login` silently wrote `{"apiKey":"2"}` to the config file and broke every subsequent command.
- The non-interactive error message now lists `--oauth` as a third valid option.

### Changed

- `startCallbackServer` takes `{preferredPort, host, retries}` (defaults preserve `http://localhost:9876/callback` to match the dashboard's OAuth allowlist).
- Fail fast on `EADDRINUSE` with a message naming the port and the usual cause.
- SIGINT/SIGTERM cleanup closes the listener, so Ctrl-C during OAuth frees the port immediately.

## [0.2.1] - 2026-04-09

### Fixed

Refinements to the OAuth2 login flow introduced in 0.2.0 ([#27]):

- Redirect URI compatibility — use `http://localhost:9876/callback` with an unencoded query string so better-auth can validate it against the registered URL.
- Fixed callback port (9876) — better-auth requires a stable `redirect_uri`. Fails fast with a clear error when the port is taken.
- Organization discovery — fetch orgs via `/api/auth/oauth/organizations` instead of parsing them out of the scope string; pick the first org when several are available.
- Stale `baseUrl` reset — clear `config.baseUrl` on login unless `--base-url` is given, to prevent leaks across sessions.
- Post-login hang — send `Connection: close` on callback responses and force-close lingering sockets, so the CLI exits immediately after `✓ Login successful` instead of hanging on browser keep-alive connections.

## [0.2.0] - 2026-04-08

### Added

- OAuth2 authentication flow on `login` ([#26]) as an alternative to pasting an API key: PKCE (S256) code exchange, a local callback server for the browser redirect, automatic API key creation scoped to the selected organization, and a 120s timeout with clear error messages.
- `--api-key` flag for non-interactive / CI usage.
- `docutray status` now shows organization info.

## [0.1.2] - 2026-04-02

### Added

- `types create` and `types update` commands ([#17]).

### Fixed

- README heading hierarchy and an outdated `--table` flag reference.

[0.10.0]: https://github.com/docutray/docutray-cli/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/docutray/docutray-cli/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/docutray/docutray-cli/compare/v0.7.1...v0.8.0
[0.7.1]: https://github.com/docutray/docutray-cli/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/docutray/docutray-cli/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/docutray/docutray-cli/compare/v0.5.1...v0.6.0
[0.5.1]: https://github.com/docutray/docutray-cli/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/docutray/docutray-cli/compare/v0.4.1...v0.5.0
[0.4.1]: https://github.com/docutray/docutray-cli/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/docutray/docutray-cli/compare/v0.3.2...v0.4.0
[0.3.2]: https://github.com/docutray/docutray-cli/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/docutray/docutray-cli/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/docutray/docutray-cli/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/docutray/docutray-cli/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/docutray/docutray-cli/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/docutray/docutray-cli/compare/v0.1.1-beta.1...v0.1.2
[#17]: https://github.com/docutray/docutray-cli/pull/17
[#26]: https://github.com/docutray/docutray-cli/pull/26
[#27]: https://github.com/docutray/docutray-cli/pull/27
[#29]: https://github.com/docutray/docutray-cli/pull/29
[#31]: https://github.com/docutray/docutray-cli/pull/31
[#32]: https://github.com/docutray/docutray-cli/issues/32
[#33]: https://github.com/docutray/docutray-cli/pull/33
[#34]: https://github.com/docutray/docutray-cli/issues/34
[#35]: https://github.com/docutray/docutray-cli/pull/35
[#36]: https://github.com/docutray/docutray-cli/pull/36
[#38]: https://github.com/docutray/docutray-cli/issues/38
[#39]: https://github.com/docutray/docutray-cli/pull/39
[#42]: https://github.com/docutray/docutray-cli/pull/42
[#44]: https://github.com/docutray/docutray-cli/issues/44
[#45]: https://github.com/docutray/docutray-cli/pull/45
[#46]: https://github.com/docutray/docutray-cli/issues/46
[#47]: https://github.com/docutray/docutray-cli/issues/47
[#48]: https://github.com/docutray/docutray-cli/pull/48
[#49]: https://github.com/docutray/docutray-cli/pull/49
[#52]: https://github.com/docutray/docutray-cli/issues/52
[#59]: https://github.com/docutray/docutray-cli/issues/59
[#62]: https://github.com/docutray/docutray-cli/issues/62
