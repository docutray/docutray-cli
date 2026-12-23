let forceJson = false

export function setForceJson(value: boolean): void {
  forceJson = value
}

export function isInteractive(): boolean {
  if (forceJson) return false
  return process.stdout.isTTY === true
}

export function isStderrInteractive(): boolean {
  if (forceJson) return false
  return process.stderr.isTTY === true
}

export function outputJson(data: unknown): void {
  process.stdout.write(JSON.stringify(data, sanitizeReplacer, 2) + '\n')
}

// Strips internal SDK fields that may carry credentials (e.g. Page.pageOptions
// from the docutray SDK leaks the apiKey). Defense-in-depth so any future
// command that returns an SDK object with these fields stays safe.
function sanitizeReplacer(key: string, value: unknown): unknown {
  if (key === 'pageOptions') return undefined
  return value
}

export function outputError(error: unknown): void {
  const fallbackMessage = error instanceof Error ? error.message : String(error)

  // Duck-type API errors: check for statusCode and body (from SDK's APIError)
  const isApiError =
    error instanceof Error &&
    'statusCode' in error &&
    typeof (error as Record<string, unknown>).statusCode === 'number' &&
    'body' in error &&
    typeof (error as Record<string, unknown>).body === 'object' &&
    (error as Record<string, unknown>).body !== null
  const statusCode = isApiError ? (error as Record<string, unknown>).statusCode as number : undefined
  const body = isApiError ? (error as Record<string, unknown>).body as Record<string, unknown> : undefined
  const requestId = isApiError ? (error as Record<string, unknown>).requestId as string | undefined : undefined
  // DSLValidationError from the SDK: rules that failed to compile
  const rawDiagnostics = error instanceof Error ? (error as unknown as Record<string, unknown>).diagnostics : undefined
  const diagnostics = Array.isArray(rawDiagnostics) && rawDiagnostics.length > 0
    ? rawDiagnostics as Array<{column: number; line: number; message: string}>
    : undefined

  // Extract detailed message from body.error or body.message, falling back to error.message
  const apiMessage =
    body && typeof body.error === 'string'
      ? body.error
      : body && typeof body.message === 'string'
        ? body.message
        : fallbackMessage
  // After a 502 or 504 the SDK warns in error.message, not in the body, that sending again can be billed again
  const billingNote = /The server may still be processing the document.*/s.exec(fallbackMessage)?.[0]
  const detailMessage = billingNote && !apiMessage.includes(billingNote)
    ? `${apiMessage.replace(/\.$/, '')}. ${billingNote}`
    : apiMessage

  if (isStderrInteractive()) {
    const suffix = statusCode !== undefined ? ` (${statusCode})` : ''
    process.stderr.write(`\u2717 Error: ${detailMessage}${suffix}\n`)
    for (const d of diagnostics ?? []) {
      process.stderr.write(`  line ${d.line}, column ${d.column}: ${d.message}\n`)
    }
  } else {
    const output: Record<string, unknown> = {error: detailMessage}
    if (statusCode !== undefined) {
      output.status = statusCode
    }

    if (requestId !== undefined) {
      output.requestId = requestId
    }

    if (diagnostics) {
      output.diagnostics = diagnostics
    }

    process.stderr.write(JSON.stringify(output, null, 2) + '\n')
  }
}

/**
 * Reports a job that ended with status ERROR: the error on stderr and exit
 * code 1. The SDK's wait() resolves in that case, so the caller has already
 * written the full result to stdout.
 */
export function outputJobError(job: string, error: null | string | undefined | {message?: string}): void {
  const message = typeof error === 'string' ? error : error?.message
  outputError(new Error(`${job} failed: ${message || 'unknown error'}`))
  // Not exit(): it can cut a large JSON on a pipe before it is flushed.
  process.exitCode = 1
}

export function outputWarning(message: string): void {
  if (isStderrInteractive()) {
    process.stderr.write(`\u26a0 Warning: ${message}\n`)
  } else {
    process.stderr.write(JSON.stringify({warning: message}) + '\n')
  }
}

export function outputTable(rows: Record<string, unknown>[], columns: string[]): void {
  if (rows.length === 0) {
    process.stdout.write('No results found.\n')
    return
  }

  const widths = columns.map((col) => {
    const values = rows.map((row) => String(row[col] ?? ''))
    return Math.max(col.length, ...values.map((v) => v.length))
  })

  const header = columns.map((col, i) => col.toUpperCase().padEnd(widths[i]!)).join('  ')
  const separator = widths.map((w) => '\u2500'.repeat(w)).join('  ')

  process.stdout.write(header + '\n')
  process.stdout.write(separator + '\n')

  for (const row of rows) {
    const line = columns.map((col, i) => String(row[col] ?? '').padEnd(widths[i]!)).join('  ')
    process.stdout.write(line + '\n')
  }
}

export function outputKeyValue(data: unknown, entries: Array<{key: string; value: string; icon?: string}>): void {
  if (isInteractive()) {
    for (const {key, value, icon} of entries) {
      process.stdout.write(`${icon ? icon + ' ' : '  '}${key}:  ${value}\n`)
    }
  } else {
    outputJson(data)
  }
}

export function outputList(data: unknown, rows: Record<string, unknown>[], columns: string[], footer?: string): void {
  if (isInteractive()) {
    outputTable(rows, columns)
    if (footer) {
      process.stdout.write('\n' + footer + '\n')
    }
  } else {
    outputJson(data)
  }
}

export function outputSuccess(data: unknown, message: string): void {
  if (isInteractive()) {
    process.stdout.write(`\u2713 ${message}\n`)
  } else {
    outputJson(data)
  }
}
