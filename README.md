@docutray/cli
=============

[![npm version](https://img.shields.io/npm/v/@docutray/cli.svg)](https://www.npmjs.com/package/@docutray/cli)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org/)

Official [DocuTray](https://docutray.com) CLI — AI-powered document processing from the command line.

Designed for **AI agents** (Claude Code, Copilot, Codex) and **automation pipelines**. JSON output when piped, clear exit codes and no interactive prompts (except `login` without arguments).

## Installation

```bash
npm install -g @docutray/cli
```

Or run directly without installing:

```bash
npx @docutray/cli <command>
```

## Quickstart

```bash
# Authenticate in the browser and choose your organization
docutray login --oauth

# List available document types
docutray types list

# Convert a document to structured data
docutray convert invoice.pdf --type electronic_invoice

# For documents of many pages, start the conversion and poll for the result
docutray convert invoice.pdf --type electronic_invoice --async
```

## Commands

<!-- commands -->
## Command Topics

* [`docutray autocomplete`](docs/commands/autocomplete.md) - Display autocomplete installation instructions.
* [`docutray convert`](docs/commands/convert.md) - Convert a document to structured data using a specified document type schema. Accepts a local file path or a public URL as the source. By default, processing is synchronous — the command waits and returns the extracted data. Use --async for long documents: it polls for completion with status updates on stderr. If the conversion fails, the command writes its full status to stdout, the error to stderr and exits with code 1.
* [`docutray identify`](docs/commands/identify.md) - Identify the type of a document by analyzing its content. Returns the best-matching document type along with alternative matches ranked by confidence score. By default all published document types of your organization are considered (drafts and public platform types are not); use --types to restrict identification to a specific set of document types or to include public types. With a platform (admin) API key, always pass --types. Accepts a local file path or a public URL.
* [`docutray login`](docs/commands/login.md) - Configure your DocuTray API key for authentication. When called without arguments, prompts to choose between pasting an existing API key or authenticating via OAuth2 in the browser. For non-interactive shells (CI, AI coding agents), use --oauth to drive the OAuth flow end-to-end without a TTY: the CLI prints the authorization URL on stderr, opens your browser, waits for the callback, and writes the resulting API key to ~/.config/docutray/config.json.
* [`docutray logout`](docs/commands/logout.md) - Clear stored credentials by removing the local configuration file. This does not invalidate the API key itself — it only removes it from this machine. Has no effect if you are authenticating via the DOCUTRAY_API_KEY environment variable.
* [`docutray split`](docs/commands/split.md) - Split a file with several documents into typed segments, and check a split's status. Split does not extract data: use --extract to crop and convert each segment.
* [`docutray status`](docs/commands/status.md) - Show current authentication status and configuration. Displays whether you are authenticated, the masked API key, the credential source (environment variable or config file), the API base URL, and the config file path. Useful for verifying your setup before running commands.
* [`docutray steps`](docs/commands/steps.md) - Execute and monitor document processing steps. Steps are reusable processing pipelines that can be applied to documents for extraction, transformation, and validation.
* [`docutray types`](docs/commands/types.md) - Manage document types (extraction schemas). Document types define the fields and structure that DocuTray extracts from documents during conversion.

<!-- commandsstop -->

## Export specs

A document type can carry a **conversion spec** — the mapping from extracted JSON
to CSV/Excel columns used by tray export. It comes in two shapes: single-table
(`{"columns": [...]}`) or multi-sheet (`{"sheets": [{"name": "...", "columns": [...]}]}`).

```bash
# Create a type with an export spec (file path or inline JSON)
docutray types create --name "Invoice" --code invoice --description "..." \
  --schema schema.json --conversion-spec spec.json

# Replace the spec on an existing type. The API adds your organization's prefix
# to the code on creation: "invoice" is stored as, for example, "acme_invoice"
docutray types update acme_invoice --conversion-spec spec.json

# Remove the spec
docutray types update acme_invoice --no-conversion-spec

# Inspect it
docutray types get acme_invoice            # → "Export spec: 2 sheets, 14 columns"
docutray types export acme_invoice | jq .conversionSpec
```

`--conversion-spec` also accepts a full `types export` payload and pulls the
`conversionSpec` out of it. And since `types export` output includes the spec,
the round-trip carries it over without extra flags:

```bash
docutray types export factura -o factura.json
docutray types create --name "Copia" --code factura_copy \
  --description "Copy" --schema factura.json   # → schema + export spec
```

`types update --schema` deliberately does *not* carry the spec: an update only
touches the fields you name, so use `--conversion-spec` to change it.

> Requires a DocuTray API deployment that supports `conversionSpec` on document
> types. Against an older deployment the field is accepted and silently ignored —
> run `docutray types export <code>` to confirm the spec was stored.

## Authentication

The CLI resolves the API key in this order:

1. **Environment variable** `DOCUTRAY_API_KEY` (recommended for CI/CD and AI agents)
2. **Config file** `~/.config/docutray/config.json` (set via `docutray login`)

### CI/CD and automation

```bash
# Set the env var in your CI pipeline
export DOCUTRAY_API_KEY=<your-api-key>

# All commands will use it automatically
docutray convert invoice.pdf --type electronic_invoice
```

### AI coding agents (Claude Code, Cursor, Codex)

When the CLI runs inside an agent, stdin is not a TTY and the interactive
prompt is unreachable. Use `--oauth` to drive the full OAuth flow without a
TTY: the CLI prints the authorization URL on stderr, opens your browser, and
writes the resulting API key to `~/.config/docutray/config.json`.

```bash
docutray login --oauth
# stderr → "Open this URL to authorize: https://app.docutray.com/oauth/..."
# (your browser opens; authorize there)
# stdout ← {"message":"Login successful","apiKey":"dtQx****7aZk","organizationId":"…","organizationName":"Acme","configPath":"…"}

docutray status
# {"authenticated": true, ...}
```

Use `--no-browser` to suppress the auto-open (the URL is still printed to
stderr) and `--timeout <seconds>` to override the 180s default.

### Multiple environments

```bash
# Use --base-url for staging or custom deployments
docutray login --base-url https://staging.docutray.com
```

## Output format

- **JSON when stdout is piped** — one JSON document, for AI agents and scripts
- **Human-friendly output in TTY** — tables, key-value pairs, and icons when running interactively
- **`--json` flag** — force JSON output in a terminal
- **Exit code `0`** — success
- **Exit code `1`** — the command failed, or the document ended in `ERROR`, with JSON error details on stderr
- **Exit code `2`** — unknown flag or invalid flag value, with a plain text message on stderr

`types rules test` has [its own codes](docs/guides/document-types.md#testing-rules-without-saving-them).

### Timeouts and billing

A timeout does not cancel the work and does not avoid its cost: the server may still be processing the document. Do not send it again; resume with the ID in the error message (`docutray convert status <conversion-id>`). Use `--async` for documents of many pages. The [AI agent guide](docs/guides/ai-agent-usage.md#timeouts-retries-and-billing) has the limits of every command and what is retried.

### Piping and composition

```bash
# Extract specific fields with jq
docutray types list --limit 100 | jq '.data[].codeType'

# Chain commands
docutray identify document.pdf | jq -r '.document_type.code' | xargs -I{} docutray convert document.pdf -t {}

# Use in shell scripts
if docutray status | jq -e '.authenticated' > /dev/null 2>&1; then
  echo "An API key is configured"
fi
```

## Development

```bash
git clone https://github.com/docutray/docutray-cli.git
cd docutray-cli
npm install
npm run build
npm link
```

### Scripts

```bash
npm run dev              # Watch mode for TypeScript compilation
npm run build            # Compile TypeScript
npm run test             # Run tests
npm run docs:generate    # Regenerate command reference docs
```

## Documentation

- [Authentication guide](docs/guides/authentication.md)
- [Document processing guide](docs/guides/document-processing.md)
- [Document types guide](docs/guides/document-types.md)
- [AI agent usage guide](docs/guides/ai-agent-usage.md)
- [Command reference](docs/commands/)
- [Changelog](CHANGELOG.md)

## Links

- [API Documentation](https://docs.docutray.com)
- [Node SDK](https://www.npmjs.com/package/docutray)
- [Dashboard](https://app.docutray.com)
