import {Args, Flags} from '@oclif/core'
import type {ConversionStatus, SplitParams, SplitSegment, SplitStatus} from 'docutray'
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {basename, join} from 'node:path'

import {BaseCommand} from '../base-command.js'
import {createClient} from '../client.js'
import {isInteractive, isStderrInteractive, outputError, outputJson, outputTable, outputWarning, setForceJson} from '../output.js'
import {parseJsonFlag, validateSource} from '../validators.js'

/** What happened to one segment with --extract or --output-dir. */
interface SegmentOutput {
  conversion?: {
    conversion_id: string
    data?: Record<string, unknown> | null
    error?: null | string
    status: string
    validation?: ConversionStatus['validation']
  }
  crop?: {contentType: string; filename: string; method: string; path?: string; warning?: string}
  /** The segment could not be cropped, saved or sent to convert. */
  error?: string
  skipped?: string
}

type SplitSegmentOutput = SegmentOutput & SplitSegment

export default class Split extends BaseCommand {
  static args = {
    source: Args.string({description: 'File path or URL of the file to split', required: true}),
  }

  static description = `Split a file that holds several documents (a scanned bundle, an expense report with its receipts, a photo of several receipts) into segments: one per document, with its page range, its document type among --types (or "otro" for pages that match none) and, in beta, the regions where it sits on each page. Split does not extract data: add --extract to crop every segment on this machine and convert it with its document type, or --output-dir to save the crops. Accepts a PDF up to 100 pages or a single-page image, as a local path or a public URL.`

  static examples = [
    {command: '<%= config.bin %> split bundle.pdf --types factura,boleta', description: 'Split a local PDF among two candidate types'},
    {command: '<%= config.bin %> split bundle.pdf -t factura,boleta --extract', description: 'Split, then crop and convert every segment that is not "otro"'},
    {command: '<%= config.bin %> split photo.jpg -t boleta --output-dir crops', description: 'Save each segment as its own file (PDF or PNG) without converting'},
    {command: '<%= config.bin %> split https://example.com/bundle.pdf -t factura --no-wait', description: 'Start the split and return its split_id right away'},
    {command: '<%= config.bin %> split bundle.pdf -t factura --metadata \'{"batch":"2026-12-01"}\'', description: 'Attach metadata, echoed in the status and the SPLIT_* webhooks'},
  ]

  static flags = {
    extract: Flags.boolean({default: false, description: 'Crop every segment that is not "otro" on this machine and convert it with its document type; each segment gets a "conversion" with its data'}),
    json: Flags.boolean({default: false, description: 'Output as JSON (default when piped)'}),
    metadata: Flags.string({description: 'JSON object attached to the split, up to 64 KB (e.g. \'{"key":"value"}\'). The key "_split" is reserved'}),
    'output-dir': Flags.string({description: 'Save the crop of every segment that is not "otro" in this directory, as segment-<index>-<code>.pdf or .png'}),
    // A split of 100 pages runs its calls one after another: 300 s (convert's default) is short.
    timeout: Flags.integer({default: 900, description: 'Polling timeout in seconds, for the split and for each conversion of --extract', min: 1}),
    types: Flags.string({char: 't', description: 'Comma-separated candidate document type codes, 1 to 20 (see: docutray types list). Do not include "otro": it is implicit', required: true}),
    wait: Flags.boolean({allowNo: true, default: true, description: 'Wait for the split to finish (use --no-wait to return the split_id right away)'}),
  }

  async run(): Promise<void> {
    const {args, flags} = await this.parse(Split)
    setForceJson(flags.json)

    let conversionsFailed = false
    try {
      if (!flags.wait && (flags.extract || flags['output-dir'])) {
        throw new Error('--extract and --output-dir need the split result: do not combine them with --no-wait')
      }

      const client = createClient()
      const {isUrl} = validateSource(args.source)
      const documentTypeCodeOptions = flags.types.split(',').map((t) => t.trim()).filter(Boolean)
      const params: SplitParams = {
        documentTypeCodeOptions,
        ...(flags.metadata && {documentMetadata: parseJsonFlag(flags.metadata, '--metadata')}),
        ...(isUrl
          ? {url: args.source}
          : {file: readFileSync(args.source), filename: basename(args.source)}),
      }

      const split = await client.split.create(params)
      const splitId = split.split_id
      progress({splitId, status: split.status})

      if (!flags.wait) {
        outputJson({split_id: split.split_id, status: split.status, status_url: split.status_url})
        return
      }

      let result: SplitStatus
      try {
        result = await split.wait({
          onStatus: (s) => progress({splitId, status: s.status}),
          timeout: flags.timeout * 1000,
        })
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        if (/timed? ?out/i.test(msg)) {
          throw new Error(`${msg} (splitId: ${splitId}). Check it later with "docutray split status ${splitId}".`)
        }

        throw error
      }

      if (result.status === 'FAILED') {
        throw new Error(`Split ${splitId} failed: ${result.error ?? 'unknown error'}`)
      }

      if (!flags.extract && !flags['output-dir']) {
        outputSplit(result)
        return
      }

      // From here on the split exists (and conversions get billed): whatever
      // fails, the output keeps split_id and every segment, and the exit code flags it.
      let segments: SplitSegmentOutput[] = result.segments ?? []
      let extractError: string | undefined
      try {
        const file = isUrl ? await download(args.source, flags.timeout * 1000) : (params.file as Buffer)
        segments = await processSegments(client, result, file, {
          extract: flags.extract,
          filename: isUrl ? new URL(args.source).pathname : args.source,
          outputDir: flags['output-dir'],
          timeoutMs: flags.timeout * 1000,
        })
      } catch (error) {
        extractError = error instanceof Error ? error.message : String(error)
      }

      outputSplit({...result, segments, ...(extractError && {extract_error: extractError})})
      conversionsFailed =
        extractError !== undefined ||
        segments.some((s) => s.error !== undefined || (s.conversion && s.conversion.status !== 'SUCCESS'))
    } catch (error) {
      outputError(error)
      this.exit(1)
    }

    // A segment that failed is in the output; the exit code flags it.
    if (conversionsFailed) this.exit(1)
  }
}

/** Status updates go to stderr, so stdout keeps only the result. */
function progress(update: {conversionId?: string; segment?: number; splitId: string; status: string}): void {
  if (isStderrInteractive()) {
    const what = update.conversionId ? `Segment ${update.segment} conversion ${update.conversionId}` : `Split ${update.splitId}`
    process.stderr.write(`⟳ ${what}: ${update.status}\n`)
  } else {
    process.stderr.write(JSON.stringify(update) + '\n')
  }
}

async function download(url: string, timeoutMs: number): Promise<Buffer> {
  const response = await fetch(url, {signal: AbortSignal.timeout(timeoutMs)})
  if (!response.ok) throw new Error(`Could not download ${url} to crop it: ${response.status} ${response.statusText}`)
  return Buffer.from(await response.arrayBuffer())
}

async function processSegments(
  client: ReturnType<typeof createClient>,
  result: SplitStatus,
  file: Buffer,
  options: {extract: boolean; filename: string; outputDir?: string; timeoutMs: number},
): Promise<SplitSegmentOutput[]> {
  // Loaded only here: pdf.js is heavy and the other commands do not need it.
  const {cropSegment} = await import('docutray/split')
  if (options.outputDir) mkdirSync(options.outputDir, {recursive: true})

  const outputs: SplitSegmentOutput[] = []
  for (const segment of result.segments ?? []) {
    const code = segment.document_type.code
    if (code === 'otro') {
      outputs.push({...segment, skipped: 'otro: no document type to extract'})
      continue
    }

    const output: SplitSegmentOutput = {...segment}
    outputs.push(output)
    // One failing segment does not stop the others.
    let crop: Awaited<ReturnType<typeof cropSegment>>
    try {
      crop = await cropSegment(file, segment, {filename: options.filename})
      if (crop.warning) outputWarning(crop.warning)
      output.crop = {contentType: crop.contentType, filename: crop.filename, method: crop.method, ...(crop.warning && {warning: crop.warning})}
      if (options.outputDir) {
        const path = join(options.outputDir, crop.filename)
        writeFileSync(path, crop.content)
        output.crop.path = path
      }
    } catch (error) {
      output.error = `Could not crop segment ${segment.index}: ${errorMessage(error)}`
      continue
    }

    if (!options.extract) continue

    let conversion: Awaited<ReturnType<typeof client.convert.runAsync>>
    try {
      conversion = await client.convert.runAsync({
        documentMetadata: {segment_index: segment.index, split_id: result.split_id},
        documentTypeCode: code,
        file: crop.content,
        filename: crop.filename,
      })
    } catch (error) {
      output.error = `Could not start the conversion of segment ${segment.index}: ${errorMessage(error)}`
      continue
    }

    const conversionId = conversion.conversion_id
    let lastStatus: string = conversion.status
    progress({conversionId, segment: segment.index, splitId: result.split_id, status: lastStatus})
    try {
      const final = await conversion.wait({
        onStatus(s) {
          lastStatus = s.status
          progress({conversionId, segment: segment.index, splitId: result.split_id, status: s.status})
        },
        timeout: options.timeoutMs,
      })
      output.conversion = {
        conversion_id: final.conversion_id,
        data: final.data,
        error: final.error,
        status: final.status,
        validation: final.validation,
      }
    } catch (error) {
      // Started (and billed): keep its id so it can be read later.
      output.conversion = {
        conversion_id: conversionId,
        error: `${errorMessage(error)}. Check it later with "docutray convert status ${conversionId}".`,
        status: lastStatus,
      }
    }
  }

  return outputs
}

function errorMessage(error: unknown): string {
  const body = (error as {body?: {error?: unknown; message?: unknown}} | undefined)?.body
  const detail = typeof body?.error === 'string' ? body.error : typeof body?.message === 'string' ? body.message : undefined
  const status = (error as {statusCode?: unknown} | undefined)?.statusCode
  const message = detail ?? (error instanceof Error ? error.message : String(error))
  return typeof status === 'number' ? `${message} (${status})` : message
}

/** JSON when piped; in a TTY, a table of segments plus the data of each conversion. */
export function outputSplit(result: Omit<SplitStatus, 'segments'> & {extract_error?: string; segments?: SplitSegmentOutput[]}): void {
  if (!isInteractive()) {
    outputJson(result)
    return
  }

  process.stdout.write(`✓ Split ${result.split_id}: ${result.segments?.length ?? 0} segments, ${result.page_count} pages\n\n`)
  outputTable(
    (result.segments ?? []).map((s) => ({
      confidence: s.document_type.confidence_level,
      index: s.index,
      pages: s.pages.start === s.pages.end ? String(s.pages.start) : `${s.pages.start}-${s.pages.end}`,
      regions: s.regions === null ? '-' : String(s.regions.length),
      result: s.conversion
        ? `${s.conversion.status} ${s.conversion.conversion_id}`
        : s.error ? 'ERROR' : s.crop?.path ?? s.skipped ?? '',
      shared: s.flags.multiple_documents_on_page ? 'yes' : '',
      type: s.document_type.code,
    })),
    ['index', 'type', 'pages', 'confidence', 'regions', 'shared', 'result'],
  )

  if (result.extract_error) process.stdout.write(`\n\u2717 ${result.extract_error}\n`)
  for (const s of result.segments ?? []) {
    if (s.error) process.stdout.write(`\n\u2717 ${s.error}\n`)
    if (!s.conversion) continue
    process.stdout.write(`\nSegment ${s.index} (${s.document_type.code}):\n`)
    process.stdout.write(
      s.conversion.status === 'SUCCESS'
        ? JSON.stringify(s.conversion.data, null, 2) + '\n'
        : `✗ ${s.conversion.error ?? s.conversion.status}\n`,
    )
  }
}
