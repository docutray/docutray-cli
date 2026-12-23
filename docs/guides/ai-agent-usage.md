# AI agent usage

This guide covers how to use the DocuTray CLI from AI agents (Claude Code, GitHub Copilot, Codex) and automation scripts. The CLI is designed with AI agents as a primary audience — every design decision reflects this.

## Design principles for agents

- **JSON output when piped** — in an agent shell or a pipe, every command writes one JSON document to stdout. In a terminal it prints tables and text instead; add `--json` to get JSON there too
- **No interactive prompts** — every command works with flags and arguments. The exception is `login` without arguments in a terminal
- **Clear exit codes** — `0` for success, `1` when the command or the processing of the document fails, with JSON details on stderr (see [Exit codes](#exit-codes))
- **Composable** — commands can be piped and chained with standard Unix tools

## Authentication for agents

On a machine with a browser, use OAuth. It works without a TTY, and the API key never enters the agent's conversation:

```bash
docutray login --oauth
```

The command prints the authorization URL on stderr and waits up to 180 seconds for someone to authorize it in the browser. Do not run `docutray login` without arguments from an agent: it asks questions on the terminal.

In CI, containers and other environments without a browser, set `DOCUTRAY_API_KEY`:

```bash
export DOCUTRAY_API_KEY=<your-api-key>
```

The variable takes precedence over the key saved by `login`. See the [authentication guide](authentication.md) for details.

### Verifying authentication

`docutray status` only checks that an API key is configured on this machine. It does not call the API, so `authenticated` is also `true` for a revoked key:

```bash
docutray status | jq -e '.authenticated'
# Exit code 0 if a key is configured, 1 if not
```

To check that the API accepts the key, make a call that costs nothing:

```bash
docutray types list --limit 1 > /dev/null && echo "The key works"
```

## Parsing JSON output

All commands return structured JSON. Use `jq` or your language's JSON parser.

### Extracting fields

```bash
# Get the extracted data from a conversion
docutray convert invoice.pdf -t electronic_invoice | jq '.data'

# Get the detected document type code
docutray identify document.pdf | jq -r '.document_type.code'

# List the document type codes of the first page (up to 100 types)
docutray types list --limit 100 | jq -r '.data[].codeType'
```

### Error handling

Errors are written to stderr as JSON:

```bash
# Keep the result and the error apart
if result=$(docutray convert invoice.pdf -t bad_type 2> error.json); then
  jq '.data' <<< "$result"
else
  echo "Failed: $(jq -rs 'last.error' error.json)"
fi
```

`--async`, `split` and `steps run` also write one JSON line to stderr for each status update, before the error if there is one. `jq -s 'last'` reads the last JSON document, which is the error, in every case.

### Exit codes

| Code | Meaning |
|---|---|
| `0` | Success |
| `1` | The command failed (missing argument, API error, timeout) or the document ended in `ERROR` |
| `2` | Unknown flag or invalid flag value: the message on stderr is **plain text**, not JSON |

- When `convert --async`, `identify --async` or `steps run` ends in `ERROR`, stdout still has the full JSON with its `status` and `error`, and the exit code is `1`.
- With `split --extract`, the exit code is `1` if any segment failed.
- The commands that only read a status (`convert status`, `split status`, `steps status`) exit with `0` even when that status is `ERROR`: read the `status` field.
- `types rules test` has [its own codes](document-types.md#testing-rules-without-saving-them): `1` means that the data is invalid, and `2` any other error.

## Timeouts, retries and billing

**A timeout does not cancel the work and does not avoid its cost.** The server may still be processing the document, so sending it again can be billed again.

| Command | How long it waits | After a timeout |
|---|---|---|
| `convert`, `identify` | One request, up to 5 minutes | There is no ID to resume with. Check your usage before you send the document again |
| `convert --async` | `--timeout`, 300 s by default | `docutray convert status <conversion-id>` |
| `identify --async` | 5 minutes, fixed | The CLI has no command to read it later |
| `steps run` | 5 minutes, fixed | `docutray steps status <execution-id>` |
| `split` | `--timeout`, 1800 s by default | `docutray split status <split-id>` |

When there is a command to resume with, the error message names it with the ID. For documents of many pages use `convert --async`: it has no request held open, and its ID lets you resume without sending the document again.

The CLI sends a document again by itself only if it is certain that the server did not start working on it: it could not connect, or the API answered `429` or `503`. It never does it after a timeout, a lost connection or another error.

> CLI 0.9.0 and earlier behave differently: `convert` and `identify` wait 60 seconds, and after a timeout or a `5xx` error they send the document again up to 2 times. With those versions, use `--async` for any document that can take more than a minute.

## Common agent patterns

### Identify then convert

The most common workflow — detect the document type, then convert:

```bash
TYPE=$(docutray identify document.pdf | jq -re '.document_type.code') || exit 1
docutray convert document.pdf --type "$TYPE"
```

Without `--types`, `identify` considers the published types of your organization. It leaves out the drafts, which `convert` rejects too (see [Publishing](document-types.md#publishing)).

### Batch processing with error collection

```bash
mkdir -p results
errors=()
for file in documents/*.pdf; do
  name=$(basename "$file" .pdf)
  if ! docutray convert "$file" -t electronic_invoice --async > "results/$name.json" 2> "results/$name.log"; then
    errors+=("$file")
  fi
done

if [ ${#errors[@]} -gt 0 ]; then
  echo "Failed files: ${errors[*]}" >&2
fi
```

Each `.log` file has the error and, if the conversion started, its ID. After a timeout, or if reading the status failed, use `docutray convert status` with that ID. Without an ID, sending the document failed: the error says if the server may still be processing it. Running the whole batch again converts, and bills, every file again.

### Checking if a document type exists

```bash
if docutray types get my_type > /dev/null 2>&1; then
  echo "Type exists"
else
  echo "Type not found"
fi
```

### Async processing with status polling

```bash
# Start step execution without waiting
exec_id=$(docutray steps run extract-fields invoice.pdf --no-wait | jq -re '.id') || exit 1
echo "Execution: $exec_id" >&2 # To resume with this ID if the loop stops

# Poll until complete
while true; do
  result=$(docutray steps status "$exec_id") || exit 1
  case "$(jq -r '.status' <<< "$result")" in
    SUCCESS) jq '.data' <<< "$result"; break ;;
    ERROR) jq -r '.error.message' <<< "$result" >&2; exit 1 ;;
    *) sleep 2 ;; # ENQUEUED or PROCESSING
  esac
done
```

Conversions, identifications and steps use the same states: `ENQUEUED`, `PROCESSING`, `SUCCESS` and `ERROR`. A split that fails ends in `FAILED`.

## Integration examples

### Claude Code

When using DocuTray from Claude Code, the CLI's JSON output and clear exit codes make it straightforward:

```
You: Convert invoice.pdf using the electronic_invoice type
Claude Code: $ docutray convert invoice.pdf --type electronic_invoice
```

Claude Code can parse the JSON output directly and present results in a readable format.

### GitHub Actions

```yaml
- name: Process documents
  env:
    DOCUTRAY_API_KEY: ${{ secrets.DOCUTRAY_API_KEY }}
  run: |
    mkdir -p processed
    failed=0
    for file in uploads/*.pdf; do
      docutray convert "$file" -t electronic_invoice --async > "processed/$(basename "$file" .pdf).json" \
        || { echo "Failed: $file" >&2; failed=1; }
    done
    exit "$failed"
```

One failed file does not stop the others, and the step still fails at the end. The log has the ID of each conversion: running the job again converts, and bills, every file again.

### Node.js scripts

```javascript
import { execSync } from 'node:child_process';

const result = JSON.parse(
  execSync('docutray convert invoice.pdf -t electronic_invoice', {
    encoding: 'utf-8',
    env: { ...process.env, DOCUTRAY_API_KEY: '<your-api-key>' },
  })
);

console.log(result.data);
```

### Python scripts

```python
import json
import os
import subprocess

result = subprocess.run(
    ["docutray", "convert", "invoice.pdf", "-t", "electronic_invoice"],
    capture_output=True, text=True,
    env={**os.environ, "DOCUTRAY_API_KEY": "<your-api-key>"}
)

if result.returncode == 0:
    data = json.loads(result.stdout)
    print(data["data"])
else:
    error = json.loads(result.stderr)
    print(f"Error: {error['error']}")
```

## Tips for agent developers

1. **Always check exit codes** — don't assume success
2. **Parse stderr for errors** — error details are JSON on stderr, except for unknown flags and invalid flag values (exit code `2`)
3. **Use `--type` explicitly** — don't rely on auto-detection for production workflows
4. **Do not resend after a timeout** — resume with the ID instead: see [Timeouts, retries and billing](#timeouts-retries-and-billing)
5. **Use `jq -e`** — the `-e` flag makes `jq` exit with code 1 when the result is `false` or `null`, useful for conditionals
6. **Pipe through `jq -r`** — the `-r` flag outputs raw strings without quotes, better for shell variables
