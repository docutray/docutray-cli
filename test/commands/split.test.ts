import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {PDFDocument} from 'pdf-lib'

vi.mock('../../src/client.js', () => ({
  createClient: vi.fn(),
}))

import {createClient} from '../../src/client.js'
import Split from '../../src/commands/split.js'
import SplitStatusCommand from '../../src/commands/split/status.js'

const mockCreateClient = vi.mocked(createClient)

const factura = {
  index: 0,
  document_type: {code: 'factura', name: 'Factura', confidence_level: 'high', evidence: 'Folio 1'},
  pages: {start: 1, end: 2},
  regions: null,
  flags: {multiple_documents_on_page: false},
}
const otro = {
  index: 1,
  document_type: {code: 'otro', name: 'Otro/No identificado', confidence_level: 'high', evidence: null},
  pages: {start: 3, end: 3},
  regions: [{page: 3, box: {x0: 0, y0: 0, x1: 1, y1: 1}}],
  flags: {multiple_documents_on_page: false},
}
const success = {
  split_id: 'split-1',
  status: 'SUCCESS',
  page_count: 3,
  document_type_code_options: ['factura', 'boleta'],
  document_metadata: null,
  request_timestamp: '2026-12-01T12:00:00.000Z',
  response_timestamp: '2026-12-01T12:00:21.000Z',
  segments: [factura, otro],
}

function mockClient(final: Record<string, unknown> = success) {
  const splitWait = vi.fn().mockResolvedValue(final)
  const convertWait = vi.fn().mockResolvedValue({
    conversion_id: 'conv-1',
    status: 'SUCCESS',
    data: {folio: '1'},
    validation: null,
    error: null,
  })
  const client = {
    convert: {
      runAsync: vi.fn().mockResolvedValue({conversion_id: 'conv-1', status: 'ENQUEUED', wait: convertWait}),
    },
    split: {
      create: vi.fn().mockResolvedValue({
        split_id: 'split-1',
        status: 'ENQUEUED',
        status_url: 'https://app.docutray.com/api/split-async/status/split-1',
        wait: splitWait,
      }),
      getStatus: vi.fn().mockResolvedValue(final),
    },
  }
  mockCreateClient.mockReturnValue(client as any)
  return {client, convertWait, splitWait}
}

async function threePagePdf(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  for (const size of [100, 200, 300]) pdf.addPage([size, size])
  return pdf.save()
}

const boleta = {...factura, index: 1, document_type: {...factura.document_type, code: 'boleta'}, pages: {start: 3, end: 3}}

describe('split', () => {
  let dir: string
  let file: string
  let stdout: string
  let stderr: string
  let exitSpy: ReturnType<typeof vi.spyOn>

  beforeEach(async () => {
    vi.clearAllMocks()
    process.exitCode = undefined
    dir = mkdtempSync(join(tmpdir(), 'docutray-split-'))
    file = join(dir, 'bundle.pdf')
    writeFileSync(file, await threePagePdf())
    stdout = ''
    stderr = ''
    vi.spyOn(process.stdout, 'write').mockImplementation((data) => {
      stdout += String(data)
      return true
    })
    vi.spyOn(process.stderr, 'write').mockImplementation((data) => {
      stderr += String(data)
      return true
    })
    exitSpy = vi.spyOn(Split.prototype, 'exit').mockImplementation(() => {
      throw new Error('EXIT')
    })
  })

  afterEach(() => {
    process.exitCode = undefined
    rmSync(dir, {force: true, recursive: true})
    vi.restoreAllMocks()
  })

  it('splits a local file and prints the result as JSON when piped', async () => {
    const {client, splitWait} = mockClient()
    await Split.run([file, '-t', 'factura, boleta', '--metadata', '{"batch":"b1"}'])

    expect(client.split.create).toHaveBeenCalledWith(
      expect.objectContaining({
        documentMetadata: {batch: 'b1'},
        documentTypeCodeOptions: ['factura', 'boleta'],
        filename: 'bundle.pdf',
      }),
    )
    expect(splitWait).toHaveBeenCalledWith(expect.objectContaining({timeout: 1_800_000}))
    expect(JSON.parse(stdout)).toEqual(success)
    expect(client.convert.runAsync).not.toHaveBeenCalled()
    // Status updates go to stderr, never to stdout.
    expect(stderr).toContain(JSON.stringify({splitId: 'split-1', status: 'ENQUEUED'}))
    expect(process.exitCode).toBeUndefined()
  })

  it('sends a URL source as url when nothing is cropped', async () => {
    const {client} = mockClient()
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    await Split.run(['https://example.com/bundle.pdf', '-t', 'factura'])
    expect(client.split.create).toHaveBeenCalledWith({documentTypeCodeOptions: ['factura'], url: 'https://example.com/bundle.pdf'})
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('with --extract, downloads a URL source first and splits and crops those same bytes', async () => {
    const {client} = mockClient({...success, segments: [factura]})
    const bytes = Buffer.from(await threePagePdf())
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(bytes))
    await Split.run(['https://example.com/files/bundle.pdf?sig=abc', '-t', 'factura', '--extract'])

    expect(fetch).toHaveBeenCalledWith('https://example.com/files/bundle.pdf?sig=abc', {signal: expect.any(AbortSignal)})
    const params = client.split.create.mock.calls[0]![0]
    expect(params.url).toBeUndefined()
    expect(params.filename).toBe('bundle.pdf')
    expect(Buffer.compare(params.file, bytes)).toBe(0)
    expect((await PDFDocument.load(client.convert.runAsync.mock.calls[0]![0].file)).getPageCount()).toBe(2)
  })

  it('a URL without an extension and a generic Content-Type is typed from its bytes', async () => {
    const {client} = mockClient({...success, segments: [factura]})
    const bytes = Buffer.from(await threePagePdf())
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(bytes, {headers: {'content-type': 'application/octet-stream'}}),
    )
    await Split.run(['https://example.com/files/123/download', '-t', 'factura', '--extract'])

    const params = client.split.create.mock.calls[0]![0]
    expect(params).toMatchObject({contentType: 'application/pdf', filename: 'download.pdf'})
    expect(client.convert.runAsync.mock.calls[0]![0]).toMatchObject({filename: 'segment-0-factura.pdf'})
    expect(process.exitCode).toBeUndefined()
  })

  it('a URL without an extension takes its type from a supported Content-Type', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
      'base64',
    )
    const {client} = mockClient({...success, page_count: 1, segments: [{...factura, pages: {start: 1, end: 1}}]})
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(png, {headers: {'content-type': 'image/png; charset=binary'}}))
    await Split.run(['https://drive.example.com/uc?id=abc', '-t', 'factura', '--output-dir', join(dir, 'crops')])

    expect(client.split.create.mock.calls[0]![0]).toMatchObject({contentType: 'image/png', filename: 'uc.png'})
    expect(JSON.parse(stdout).segments[0].crop).toMatchObject({contentType: 'image/png', filename: 'segment-0-factura.png'})
  })

  it('a downloaded file of unknown type fails before the split starts', async () => {
    const {client} = mockClient()
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<html>login</html>', {headers: {'content-type': 'text/html'}}))
    await expect(Split.run(['https://example.com/share/abc', '-t', 'factura', '--extract'])).rejects.toThrow('EXIT')
    expect(client.split.create).not.toHaveBeenCalled()
    expect(stderr).toContain('Could not tell the type of https://example.com/share/abc (Content-Type: text/html)')
  })

  it('nested --metadata with a URL and --extract fails before the split, without suggesting a URL', async () => {
    const {client} = mockClient()
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(Buffer.from(await threePagePdf())))
    await expect(
      Split.run(['https://example.com/bundle.pdf', '-t', 'factura', '--extract', '--metadata', '{"batch":{"id":1}}']),
    ).rejects.toThrow('EXIT')
    expect(client.split.create).not.toHaveBeenCalled()
    expect(stderr).toContain('the URL is downloaded and uploaded as a file (nested: batch)')
    expect(stderr).toContain('split the URL without --extract and --output-dir')
  })

  it('nested --metadata with a local file fails before the split', async () => {
    const {client} = mockClient()
    await expect(Split.run([file, '-t', 'factura', '--metadata', '{"batch":{"id":1}}'])).rejects.toThrow('EXIT')
    expect(client.split.create).not.toHaveBeenCalled()
    expect(stderr).toContain('a local file is uploaded (nested: batch)')
  })

  it('a URL that cannot be downloaded fails before the split starts', async () => {
    const {client} = mockClient()
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('nope', {status: 404, statusText: 'Not Found'}))
    await expect(Split.run(['https://example.com/bundle.pdf', '-t', 'factura', '--extract'])).rejects.toThrow('EXIT')
    expect(client.split.create).not.toHaveBeenCalled()
    expect(stderr).toContain('Could not download https://example.com/bundle.pdf to crop it: 404')
  })

  it('an --output-dir that cannot be written fails before the split starts', async () => {
    const {client} = mockClient()
    const blocker = join(dir, 'a-file')
    writeFileSync(blocker, 'x')
    await expect(Split.run([file, '-t', 'factura', '--output-dir', join(blocker, 'crops')])).rejects.toThrow('EXIT')
    expect(client.split.create).not.toHaveBeenCalled()
    expect(stderr).toContain('cannot be written')
  })

  it('--no-wait returns the split_id right away (JSON when piped, key-value in a TTY)', async () => {
    const {splitWait} = mockClient()
    await Split.run([file, '-t', 'factura', '--no-wait'])
    expect(splitWait).not.toHaveBeenCalled()
    expect(JSON.parse(stdout)).toEqual({
      split_id: 'split-1',
      status: 'ENQUEUED',
      status_url: 'https://app.docutray.com/api/split-async/status/split-1',
    })

    stdout = ''
    const isTTY = process.stdout.isTTY
    process.stdout.isTTY = true
    try {
      await Split.run([file, '-t', 'factura', '--no-wait'])
    } finally {
      process.stdout.isTTY = isTTY
    }

    expect(stdout).toContain('Split ID:  split-1')
    expect(stdout).toContain('Check it:  docutray split status split-1')
  })

  it('rejects --extract with --no-wait', async () => {
    const {client} = mockClient()
    await expect(Split.run([file, '-t', 'factura', '--no-wait', '--extract'])).rejects.toThrow('EXIT')
    expect(client.split.create).not.toHaveBeenCalled()
    expect(stderr).toContain('do not combine them with --no-wait')
  })

  it('a FAILED split exits 1 with its error and how to read it', async () => {
    mockClient({...success, status: 'FAILED', segments: undefined, error: 'The model did not return one valid entry per page'})
    await expect(Split.run([file, '-t', 'factura'])).rejects.toThrow('EXIT')
    expect(exitSpy).toHaveBeenCalledWith(1)
    expect(stderr).toContain('Split split-1 failed: The model did not return one valid entry')
    expect(stderr).toContain('docutray split status split-1')
  })

  it('any error after the split started names it: a timeout points to "split status"', async () => {
    const {splitWait} = mockClient()
    splitWait.mockRejectedValue(new Error('Polling timed out after 1000ms'))
    await expect(Split.run([file, '-t', 'factura', '--timeout', '1'])).rejects.toThrow('EXIT')
    expect(stderr).toContain('(splitId: split-1)')
    expect(stderr).toContain('docutray split status split-1')
  })

  it('--output-dir saves the crop of every segment that is not otro', async () => {
    const {client} = mockClient()
    const out = join(dir, 'crops')
    await Split.run([file, '-t', 'factura', '--output-dir', out])

    const saved = join(out, 'segment-0-factura.pdf')
    expect(existsSync(saved)).toBe(true)
    const pages = (await PDFDocument.load(readFileSync(saved))).getPages().map((p) => p.getWidth())
    expect(pages).toEqual([100, 200])
    expect(existsSync(join(out, 'segment-1-otro.pdf'))).toBe(false)
    expect(client.convert.runAsync).not.toHaveBeenCalled()

    const result = JSON.parse(stdout)
    expect(result.segments[0].crop).toEqual({contentType: 'application/pdf', filename: 'segment-0-factura.pdf', method: 'pages', path: saved})
    expect(result.segments[1].skipped).toContain('otro')
  })

  it('crops a region of a PDF page into a PNG (pdfjs-dist of this CLI)', async () => {
    const {client} = mockClient({
      ...success,
      segments: [{...factura, pages: {start: 2, end: 2}, regions: [{page: 2, box: {x0: 0, y0: 0, x1: 0.5, y1: 0.5}}]}],
    })
    await Split.run([file, '-t', 'factura', '--extract'])
    const params = client.convert.runAsync.mock.calls[0]![0]
    expect(params.filename).toBe('segment-0-factura.png')
    expect(Buffer.from(params.file).subarray(1, 4).toString()).toBe('PNG')
    expect(JSON.parse(stdout).segments[0].crop.method).toBe('rendered')
  })

  it('--extract crops and converts every segment that is not otro, with the --metadata', async () => {
    const {client, convertWait} = mockClient()
    await Split.run([file, '-t', 'factura', '--extract', '--timeout', '60', '--metadata', '{"batch":"b1"}'])

    expect(client.convert.runAsync).toHaveBeenCalledTimes(1)
    const params = client.convert.runAsync.mock.calls[0]![0]
    expect(params).toMatchObject({
      documentMetadata: {batch: 'b1', segment_index: 0, split_id: 'split-1'},
      documentTypeCode: 'factura',
      filename: 'segment-0-factura.pdf',
    })
    expect((await PDFDocument.load(params.file)).getPageCount()).toBe(2)
    expect(convertWait).toHaveBeenCalledWith(expect.objectContaining({timeout: 60_000}))

    const result = JSON.parse(stdout)
    expect(result.segments[0].conversion).toEqual({conversion_id: 'conv-1', data: {folio: '1'}, error: null, status: 'SUCCESS', validation: null})
    expect(result.segments[1].conversion).toBeUndefined()
    expect(process.exitCode).toBeUndefined()
    expect(exitSpy).not.toHaveBeenCalled()
  })

  it('--extract sets exit code 1 when a conversion ends in ERROR, after printing every segment', async () => {
    const {convertWait} = mockClient()
    convertWait.mockResolvedValue({conversion_id: 'conv-1', status: 'ERROR', data: null, error: 'boom', validation: null})
    await Split.run([file, '-t', 'factura', '--extract'])
    expect(JSON.parse(stdout).segments[0].conversion.error).toBe('boom')
    // process.exitCode, not this.exit(): a large JSON on a pipe is not cut.
    expect(process.exitCode).toBe(1)
    expect(exitSpy).not.toHaveBeenCalled()
  })

  it('--extract keeps going when a conversion times out, and prints every segment with split_id', async () => {
    // Reviewer scenario: two segments, c1 SUCCESS, c2 still PROCESSING at the timeout.
    const {client} = mockClient({...success, segments: [factura, boleta]})
    const c1Wait = vi.fn().mockResolvedValue({conversion_id: 'c1', status: 'SUCCESS', data: {folio: '1'}, error: null, validation: null})
    const c2Wait = vi.fn().mockImplementation(async ({onStatus}: {onStatus: (s: {status: string}) => void}) => {
      onStatus({status: 'PROCESSING'})
      throw new Error('Polling timed out after 3000ms')
    })
    client.convert.runAsync.mockImplementation(async (params: {documentTypeCode: string}) =>
      params.documentTypeCode === 'factura'
        ? {conversion_id: 'c1', status: 'ENQUEUED', wait: c1Wait}
        : {conversion_id: 'c2', status: 'ENQUEUED', wait: c2Wait},
    )

    await Split.run([file, '-t', 'factura,boleta', '--extract', '--timeout', '3', '--json'])

    const result = JSON.parse(stdout)
    expect(result.split_id).toBe('split-1')
    expect(result.segments[0].conversion).toMatchObject({conversion_id: 'c1', status: 'SUCCESS', data: {folio: '1'}})
    expect(result.segments[1].conversion).toEqual({
      conversion_id: 'c2',
      error: 'Polling timed out after 3000ms. Check it later with "docutray convert status c2".',
      status: 'PROCESSING',
    })
    expect(process.exitCode).toBe(1)
  })

  it('--extract records a failed start or crop on its segment and converts the rest', async () => {
    const outside = {...factura, index: 2, document_type: {...factura.document_type, code: 'guia'}, pages: {start: 7, end: 7}}
    const {client} = mockClient({...success, segments: [factura, outside, boleta]})
    const quota = Object.assign(new Error('Payment Required'), {statusCode: 402, body: {error: 'Monthly page quota exceeded'}})
    client.convert.runAsync.mockImplementation(async (params: {documentTypeCode: string}) => {
      if (params.documentTypeCode === 'factura') throw quota
      return {conversion_id: 'conv-1', status: 'ENQUEUED', wait: vi.fn().mockResolvedValue({conversion_id: 'conv-1', status: 'SUCCESS', data: {}, error: null, validation: null})}
    })

    await Split.run([file, '-t', 'factura,boleta,guia', '--extract'])

    const [first, second, third] = JSON.parse(stdout).segments
    expect(first.error).toBe('Could not start the conversion of segment 0: Monthly page quota exceeded (402)')
    expect(first.conversion).toBeUndefined()
    expect(second.error).toContain('Could not crop segment 2: The file has 3 pages')
    expect(third.conversion).toMatchObject({conversion_id: 'conv-1', status: 'SUCCESS'})
    expect(client.convert.runAsync).toHaveBeenCalledTimes(2)
    expect(process.exitCode).toBe(1)
  })

  it('a TIFF with a partial region is not converted: the segment gets an error', async () => {
    const tiff = join(dir, 'photo.tiff')
    writeFileSync(tiff, Buffer.from('II*\0rest-of-a-tiff'))
    const {client} = mockClient({
      ...success,
      page_count: 1,
      segments: [{...factura, pages: {start: 1, end: 1}, regions: [{page: 1, box: {x0: 0, y0: 0, x1: 0.5, y1: 0.5}}]}],
    })
    await Split.run([tiff, '-t', 'factura', '--extract'])
    const [segment] = JSON.parse(stdout).segments
    expect(segment.crop.method).toBe('whole-file')
    expect(segment.error).toContain('Segment 0 was not cropped')
    expect(client.convert.runAsync).not.toHaveBeenCalled()
    expect(process.exitCode).toBe(1)
  })

  it('--extract runs at most 4 conversions at a time', async () => {
    const segments = Array.from({length: 6}, (_, i) => ({...factura, index: i, pages: {start: 1, end: 1}}))
    const {client} = mockClient({...success, segments})
    let inFlight = 0
    let peak = 0
    client.convert.runAsync.mockImplementation(async () => ({
      conversion_id: 'c',
      status: 'ENQUEUED',
      wait: async () => {
        inFlight++
        peak = Math.max(peak, inFlight)
        await new Promise((resolve) => setTimeout(resolve, 20))
        inFlight--
        return {conversion_id: 'c', status: 'SUCCESS', data: {}, error: null, validation: null}
      },
    }))
    await Split.run([file, '-t', 'factura', '--extract'])
    expect(client.convert.runAsync).toHaveBeenCalledTimes(6)
    expect(peak).toBe(4)
  })

  it('prints a table, the data and its validation in a TTY', async () => {
    const {convertWait} = mockClient({...success, page_count: null})
    convertWait.mockResolvedValue({
      conversion_id: 'conv-1',
      status: 'SUCCESS',
      data: {folio: '1'},
      error: null,
      validation: {valid: false, errors: [{field: 'total', message: 'total is required'}], warnings: []},
    })
    const isTTY = process.stdout.isTTY
    process.stdout.isTTY = true
    try {
      await Split.run([file, '-t', 'factura', '--extract'])
    } finally {
      process.stdout.isTTY = isTTY
    }

    expect(stdout).toContain('✓ Split split-1: 2 segments, unknown number of pages')
    expect(stdout).toMatch(/INDEX\s+TYPE\s+PAGES\s+CONFIDENCE\s+REGIONS\s+SHARED\s+RESULT/)
    expect(stdout).toMatch(/0\s+factura\s+1-2\s+high\s+-\s+SUCCESS conv-1/)
    expect(stdout).toContain('"folio": "1"')
    expect(stdout).toContain('Validation:')
  })
})

describe('split status', () => {
  let stdout: string

  beforeEach(() => {
    vi.clearAllMocks()
    stdout = ''
    vi.spyOn(process.stdout, 'write').mockImplementation((data) => {
      stdout += String(data)
      return true
    })
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  })

  afterEach(() => vi.restoreAllMocks())

  it('prints the status as JSON when piped', async () => {
    const {client} = mockClient()
    await SplitStatusCommand.run(['split-1'])
    expect(client.split.getStatus).toHaveBeenCalledWith('split-1')
    expect(JSON.parse(stdout)).toEqual(success)
  })

  it('shows a pending split as key-value in a TTY', async () => {
    mockClient({...success, status: 'PROCESSING', segments: undefined, response_timestamp: undefined})
    const isTTY = process.stdout.isTTY
    process.stdout.isTTY = true
    try {
      await SplitStatusCommand.run(['split-1'])
    } finally {
      process.stdout.isTTY = isTTY
    }

    expect(stdout).toContain('Split ID:  split-1')
    expect(stdout).toContain('Status:  PROCESSING')
    expect(stdout).toContain('Candidates:  factura, boleta')
  })
})
