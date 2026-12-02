import {Args, Flags} from '@oclif/core'
import type {ConversionStatus, SplitParams, SplitSegment, SplitStatus} from 'docutray'
import {accessSync, constants, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {basename, join} from 'node:path'

import {BaseCommand} from '../base-command.js'
import {createClient} from '../client.js'
import {
  isInteractive,
  isStderrInteractive,
  outputError,
  outputJson,
  outputKeyValue,
  outputTable,
  outputWarning,
  setForceJson,
} from '../output.js'
import {formatConversionValidation} from '../validation-output.js'
import {parseJsonFlag, validateSource} from '../validators.js'

/** Conversions of --extract in flight at the same time. */
const EXTRACT_CONCURRENCY = 4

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
type CropSegment = typeof import('docutray/split').cropSegment

export default class Split extends BaseCommand {
  static args = {
    source: Args.string({description: 'File path or URL of the file to split', required: true}),
  }

  static description = `Split a file that holds several documents (a scanned bundle, an expense report with its receipts, a photo of several receipts) into segments: one per document, with its page range, its document type among --types (or "otro" for pages that match none) and, in beta, the regions where it sits on each page. Split does not extract data: add --extract to crop every segment on this machine and convert it with its document type, or --output-dir to save the crops. Accepts a PDF up to 100 pages or a single-page image, as a local path or a public URL. A timeout does not cancel the split: read it later with "docutray split status <split_id>" instead of splitting the file again, which is billed again.`

  static examples = [
    {command: '<%= config.bin %> split bundle.pdf --types factura,boleta', description: 'Split a local PDF among two candidate types'},
    {command: '<%= config.bin %> split bundle.pdf -t factura,boleta --extract', description: 'Split, then crop and convert every segment that is not "otro"'},
    {command: '<%= config.bin %> split photo.jpg -t boleta --output-dir crops', description: 'Save each segment as its own file (PDF, PNG or the original image) without converting'},
    {command: '<%= config.bin %> split https://example.com/bundle.pdf -t factura --no-wait', description: 'Start the split and return its split_id right away'},
    {command: '<%= config.bin %> split bundle.pdf -t factura --metadata \'{"batch":"2026-12-01"}\'', description: 'Attach metadata, echoed in the status, the SPLIT_* webhooks and each conversion of --extract'},
  ]

  static flags = {
    extract: Flags.boolean({default: false, description: 'Crop every segment that is not "otro" on this machine and convert it with its document type (up to 4 at a time); each segment gets a "conversion" with its data'}),
    json: Flags.boolean({default: false, description: 'Output as JSON (default when piped)'}),
    metadata: Flags.string({description: 'JSON object attached to the split and to each conversion of --extract, up to 64 KB (e.g. \'{"key":"value"}\'). With a local file, values must be strings, numbers, booleans or null. The key "_split" is reserved'}),
    'output-dir': Flags.string({description: 'Save the crop of every segment that is not "otro" in this directory, as segment-<index>-<code> with the extension of the crop (.pdf, .png, or the original image\'s)'}),
    // A 100-page split runs its calls one after another (300 s deadline each): convert's 300 s is far too short.
    timeout: Flags.integer({default: 1800, description: 'Polling timeout in seconds, for the split and for each conversion of --extract. A timeout does not cancel the split', min: 1}),
    types: Flags.string({char: 't', description: 'Comma-separated candidate document type codes, 1 to 20 (see: docutray types list). Do not include "otro": it is implicit', required: true}),
    wait: Flags.boolean({allowNo: true, default: true, description: 'Wait for the split to finish (use --no-wait to return the split_id right away)'}),
  }

  async run(): Promise<void> {
    const {args, flags} = await this.parse(Split)
    setForceJson(flags.json)

    let splitId: string | undefined
    try {
      const cropping = flags.extract || Boolean(flags['output-dir'])
      if (!flags.wait && cropping) {
        throw new Error('--extract and --output-dir need the split result: do not combine them with --no-wait')
      }

      const client = createClient()
      const {isUrl} = validateSource(args.source)
      const documentTypeCodeOptions = flags.types.split(',').map((t) => t.trim()).filter(Boolean)
      const metadata = flags.metadata ? parseJsonFlag(flags.metadata, '--metadata') : undefined

      // Everything that can fail before billing is checked before the split starts.
      let cropSegment: CropSegment | undefined
      if (cropping) {
        // Loaded only here: pdf.js is heavy and the other commands do not need it.
        ;({cropSegment} = await import('docutray/split'))
      }

      if (flags['output-dir']) prepareOutputDir(flags['output-dir'])

      // To crop, the bytes that were split: a URL is downloaded once and sent
      // as the file, so an expiring or changing URL cannot differ from the crop.
      const filename = isUrl ? basename(new URL(args.source).pathname) || 'document' : basename(args.source)
      const file = isUrl ? (cropping ? await download(args.source, flags.timeout * 1000) : undefined) : readFileSync(args.source)
      const params: SplitParams = {
        documentTypeCodeOptions,
        ...(metadata && {documentMetadata: metadata}),
        ...(file ? {file, filename} : {url: args.source}),
      }

      const split = await client.split.create(params)
      splitId = split.split_id
      progress({splitId, status: split.status})

      if (!flags.wait) {
        const enqueued = {split_id: split.split_id, status: split.status, status_url: split.status_url}
        outputKeyValue(enqueued, [
          {key: 'Split ID', value: split.split_id},
          {icon: '○', key: 'Status', value: split.status},
          {key: 'Check it', value: `docutray split status ${split.split_id}`},
        ])
        return
      }

      const result = await split.wait({
        onStatus: (s) => progress({splitId: split.split_id, status: s.status}),
        timeout: flags.timeout * 1000,
      })

      if (result.status === 'FAILED') {
        throw new Error(`Split ${splitId} failed: ${result.error ?? 'unknown error'}`)
      }

      if (!cropSegment || !file) {
        outputSplit(result)
        return
      }

      // From here on the split exists (and conversions get billed): whatever
      // fails, the output keeps split_id and every segment, and the exit code flags it.
      const segments = await processSegments(client, result, file, cropSegment, {
        extract: flags.extract,
        filename,
        metadata,
        outputDir: flags['output-dir'],
        timeoutMs: flags.timeout * 1000,
      })
      outputSplit({...result, segments})
      // Not this.exit(): it can cut a large JSON on a pipe before it is flushed.
      if (segments.some((s) => segmentFailed(s))) process.exitCode = 1
    } catch (error) {
      outputError(splitId ? withSplitHint(error, splitId) : error)
      this.exit(1)
    }
  }
}

function segmentFailed(segment: SplitSegmentOutput): boolean {
  return segment.error !== undefined || (segment.conversion !== undefined && segment.conversion.status !== 'SUCCESS')
}

/** Any error after the split started names it, so it is read and not started (and billed) again. */
function withSplitHint(error: unknown, splitId: string): Error {
  const message = error instanceof Error ? error.message : String(error)
  const hint = `Check it with "docutray split status ${splitId}".`
  const wrapped = new Error(message.includes(splitId) ? `${message}. ${hint}` : `${message} (splitId: ${splitId}). ${hint}`)
  // outputError reads the API details (status code, body) from the error.
  const api = error as {body?: unknown; statusCode?: unknown}
  if (api && typeof api === 'object' && typeof api.statusCode === 'number') {
    Object.assign(wrapped, {body: {error: wrapped.message}, statusCode: api.statusCode})
  }

  return wrapped
}

function prepareOutputDir(dir: string): void {
  try {
    mkdirSync(dir, {recursive: true})
    accessSync(dir, constants.W_OK)
  } catch (error) {
    throw new Error(`--output-dir ${dir} cannot be written: ${error instanceof Error ? error.message : String(error)}`)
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

/** Runs `task` over `items` with at most `limit` in flight. */
async function mapWithLimit<T>(items: T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next++]!
      // eslint-disable-next-line no-await-in-loop
      await task(item)
    }
  }

  await Promise.allSettled(Array.from({length: Math.min(limit, items.length)}, worker))
}

async function processSegments(
  client: ReturnType<typeof createClient>,
  result: SplitStatus,
  file: Buffer,
  cropSegment: CropSegment,
  options: {extract: boolean; filename: string; metadata?: Record<string, unknown>; outputDir?: string; timeoutMs: number},
): Promise<SplitSegmentOutput[]> {
  const outputs: SplitSegmentOutput[] = (result.segments ?? []).map((segment) =>
    segment.document_type.code === 'otro' ? {...segment, skipped: 'otro: no document type to extract'} : {...segment},
  )

  // Each task records its own failure on its segment: one failing segment does not stop the others.
  await mapWithLimit(
    outputs.filter((output) => !output.skipped),
    EXTRACT_CONCURRENCY,
    async (output) => {
      const {index} = output
      let crop: Awaited<ReturnType<CropSegment>>
      try {
        crop = await cropSegment(file, output, {filename: options.filename})
      } catch (error) {
        output.error = `Could not crop segment ${index}: ${errorMessage(error)}`
        return
      }

      output.crop = {contentType: crop.contentType, filename: crop.filename, method: crop.method, ...(crop.warning && {warning: crop.warning})}
      if (crop.method === 'whole-file') {
        // Not a crop: converting or saving it would extract the whole file as this segment.
        output.error = `Segment ${index} was not cropped: ${crop.warning ?? 'the file cannot be cropped'}. Convert the file to PNG or PDF and split it again`
        return
      }

      if (crop.warning) outputWarning(crop.warning)
      if (options.outputDir) {
        const path = join(options.outputDir, crop.filename)
        try {
          writeFileSync(path, crop.content)
          output.crop.path = path
        } catch (error) {
          output.error = `Could not save segment ${index} to ${path}: ${errorMessage(error)}`
          return
        }
      }

      if (!options.extract) return

      let conversion: Awaited<ReturnType<typeof client.convert.runAsync>>
      try {
        conversion = await client.convert.runAsync({
          documentMetadata: {...options.metadata, segment_index: index, split_id: result.split_id},
          documentTypeCode: output.document_type.code,
          file: crop.content,
          filename: crop.filename,
        })
      } catch (error) {
        output.error = `Could not start the conversion of segment ${index}: ${errorMessage(error)}`
        return
      }

      const conversionId = conversion.conversion_id
      let lastStatus: string = conversion.status
      progress({conversionId, segment: index, splitId: result.split_id, status: lastStatus})
      try {
        const final = await conversion.wait({
          onStatus(s) {
            lastStatus = s.status
            progress({conversionId, segment: index, splitId: result.split_id, status: s.status})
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
    },
  )

  return outputs
}

function errorMessage(error: unknown): string {
  const body = (error as {body?: {error?: unknown; message?: unknown}} | undefined)?.body
  const detail = typeof body?.error === 'string' ? body.error : typeof body?.message === 'string' ? body.message : undefined
  const status = (error as {statusCode?: unknown} | undefined)?.statusCode
  const message = detail ?? (error instanceof Error ? error.message : String(error))
  return typeof status === 'number' ? `${message} (${status})` : message
}

/** JSON when piped; in a TTY, a table of segments plus the data and validation of each conversion. */
export function outputSplit(result: Omit<SplitStatus, 'segments'> & {segments?: SplitSegmentOutput[]}): void {
  if (!isInteractive()) {
    outputJson(result)
    return
  }

  const segments = result.segments ?? []
  const failed = segments.some((s) => segmentFailed(s))
  const pages = result.page_count === null ? 'unknown number of' : String(result.page_count)
  process.stdout.write(
    `${failed ? '✗' : '✓'} Split ${result.split_id}: ${segments.length} segments, ${pages} pages` +
      `${failed ? ' (some segments failed)' : ''}\n\n`,
  )
  outputTable(
    segments.map((s) => ({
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

  for (const s of segments) {
    if (s.error) process.stdout.write(`\n✗ ${s.error}\n`)
    if (!s.conversion) continue
    process.stdout.write(`\nSegment ${s.index} (${s.document_type.code}):\n`)
    if (s.conversion.status !== 'SUCCESS') {
      process.stdout.write(`✗ ${s.conversion.error ?? s.conversion.status}\n`)
      continue
    }

    process.stdout.write(JSON.stringify(s.conversion.data, null, 2) + '\n')
    const validation = formatConversionValidation(s.conversion.validation)
    if (validation.length > 0) process.stdout.write(validation.join('\n') + '\n')
  }
}
