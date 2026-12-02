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

describe('split', () => {
  let dir: string
  let file: string
  let stdout: string
  let stderrSpy: ReturnType<typeof vi.spyOn>
  let exitSpy: ReturnType<typeof vi.spyOn>

  beforeEach(async () => {
    vi.clearAllMocks()
    dir = mkdtempSync(join(tmpdir(), 'docutray-split-'))
    file = join(dir, 'bundle.pdf')
    writeFileSync(file, await threePagePdf())
    stdout = ''
    vi.spyOn(process.stdout, 'write').mockImplementation((data) => {
      stdout += String(data)
      return true
    })
    stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    exitSpy = vi.spyOn(Split.prototype, 'exit').mockImplementation(() => {
      throw new Error('EXIT')
    })
  })

  afterEach(() => {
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
    expect(splitWait).toHaveBeenCalledWith(expect.objectContaining({timeout: 900_000}))
    expect(JSON.parse(stdout)).toEqual(success)
    expect(client.convert.runAsync).not.toHaveBeenCalled()
    // Status updates go to stderr, never to stdout.
    expect(stderrSpy).toHaveBeenCalledWith(JSON.stringify({splitId: 'split-1', status: 'ENQUEUED'}) + '\n')
  })

  it('sends a URL as image_url', async () => {
    const {client} = mockClient()
    await Split.run(['https://example.com/bundle.pdf', '-t', 'factura'])
    expect(client.split.create).toHaveBeenCalledWith({documentTypeCodeOptions: ['factura'], url: 'https://example.com/bundle.pdf'})
  })

  it('--no-wait returns the split_id right away', async () => {
    const {splitWait} = mockClient()
    await Split.run([file, '-t', 'factura', '--no-wait'])
    expect(splitWait).not.toHaveBeenCalled()
    expect(JSON.parse(stdout)).toEqual({
      split_id: 'split-1',
      status: 'ENQUEUED',
      status_url: 'https://app.docutray.com/api/split-async/status/split-1',
    })
  })

  it('rejects --extract with --no-wait', async () => {
    const {client} = mockClient()
    await expect(Split.run([file, '-t', 'factura', '--no-wait', '--extract'])).rejects.toThrow('EXIT')
    expect(client.split.create).not.toHaveBeenCalled()
    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('do not combine them with --no-wait'))
  })

  it('a FAILED split exits 1 with its error', async () => {
    mockClient({...success, status: 'FAILED', segments: undefined, error: 'The model did not return one valid entry per page'})
    await expect(Split.run([file, '-t', 'factura'])).rejects.toThrow('EXIT')
    expect(exitSpy).toHaveBeenCalledWith(1)
    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('Split split-1 failed: The model did not return one valid entry'))
  })

  it('a timeout points to "split status"', async () => {
    const {splitWait} = mockClient()
    splitWait.mockRejectedValue(new Error('Polling timed out after 1000ms'))
    await expect(Split.run([file, '-t', 'factura', '--timeout', '1'])).rejects.toThrow('EXIT')
    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('docutray split status split-1'))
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

  it('--extract crops and converts every segment that is not otro', async () => {
    const {client, convertWait} = mockClient()
    await Split.run([file, '-t', 'factura', '--extract', '--timeout', '60'])

    expect(client.convert.runAsync).toHaveBeenCalledTimes(1)
    const params = client.convert.runAsync.mock.calls[0]![0]
    expect(params).toMatchObject({
      documentMetadata: {segment_index: 0, split_id: 'split-1'},
      documentTypeCode: 'factura',
      filename: 'segment-0-factura.pdf',
    })
    expect((await PDFDocument.load(params.file)).getPageCount()).toBe(2)
    expect(convertWait).toHaveBeenCalledWith(expect.objectContaining({timeout: 60_000}))

    const result = JSON.parse(stdout)
    expect(result.segments[0].conversion).toEqual({conversion_id: 'conv-1', data: {folio: '1'}, error: null, status: 'SUCCESS', validation: null})
    expect(result.segments[1].conversion).toBeUndefined()
    expect(exitSpy).not.toHaveBeenCalled()
  })

  it('--extract exits 1 when a conversion ends in ERROR, after printing every segment', async () => {
    const {convertWait} = mockClient()
    convertWait.mockResolvedValue({conversion_id: 'conv-1', status: 'ERROR', data: null, error: 'boom', validation: null})
    await expect(Split.run([file, '-t', 'factura', '--extract'])).rejects.toThrow('EXIT')
    expect(JSON.parse(stdout).segments[0].conversion.error).toBe('boom')
  })

  it('--extract keeps going when a conversion times out, and prints every segment with split_id', async () => {
    // Reviewer scenario: two segments, c1 SUCCESS, c2 still PROCESSING at the timeout.
    const boleta = {...factura, index: 1, document_type: {...factura.document_type, code: 'boleta'}, pages: {start: 3, end: 3}}
    const {client} = mockClient({...success, segments: [factura, boleta]})
    const c1Wait = vi.fn().mockResolvedValue({conversion_id: 'c1', status: 'SUCCESS', data: {folio: '1'}, error: null, validation: null})
    const c2Wait = vi.fn().mockImplementation(async ({onStatus}: {onStatus: (s: {status: string}) => void}) => {
      onStatus({status: 'PROCESSING'})
      throw new Error('Polling timed out after 3000ms')
    })
    client.convert.runAsync
      .mockResolvedValueOnce({conversion_id: 'c1', status: 'ENQUEUED', wait: c1Wait})
      .mockResolvedValueOnce({conversion_id: 'c2', status: 'ENQUEUED', wait: c2Wait})

    await expect(Split.run([file, '-t', 'factura,boleta', '--extract', '--timeout', '3', '--json'])).rejects.toThrow('EXIT')

    const result = JSON.parse(stdout)
    expect(result.split_id).toBe('split-1')
    expect(result.segments[0].conversion).toMatchObject({conversion_id: 'c1', status: 'SUCCESS', data: {folio: '1'}})
    expect(result.segments[1].conversion).toEqual({
      conversion_id: 'c2',
      error: 'Polling timed out after 3000ms. Check it later with "docutray convert status c2".',
      status: 'PROCESSING',
    })
    expect(exitSpy).toHaveBeenCalledWith(1)
  })

  it('--extract records a failed start or crop on its segment and converts the rest', async () => {
    const boleta = {...factura, index: 1, document_type: {...factura.document_type, code: 'boleta'}, pages: {start: 3, end: 3}}
    const outside = {...factura, index: 2, document_type: {...factura.document_type, code: 'guia'}, pages: {start: 7, end: 7}}
    const {client} = mockClient({...success, segments: [factura, outside, boleta]})
    const quota = Object.assign(new Error('Payment Required'), {statusCode: 402, body: {error: 'Monthly page quota exceeded'}})
    client.convert.runAsync.mockRejectedValueOnce(quota)

    await expect(Split.run([file, '-t', 'factura,boleta,guia', '--extract'])).rejects.toThrow('EXIT')

    const [first, second, third] = JSON.parse(stdout).segments
    expect(first.error).toBe('Could not start the conversion of segment 0: Monthly page quota exceeded (402)')
    expect(first.conversion).toBeUndefined()
    expect(second.error).toContain('Could not crop segment 2: The file has 3 pages')
    expect(third.conversion).toMatchObject({conversion_id: 'conv-1', status: 'SUCCESS'})
    expect(client.convert.runAsync).toHaveBeenCalledTimes(2)
  })

  it('a URL that cannot be downloaded keeps the split in the output', async () => {
    mockClient()
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('nope', {status: 404, statusText: 'Not Found'}))
    await expect(Split.run(['https://example.com/bundle.pdf', '-t', 'factura', '--extract'])).rejects.toThrow('EXIT')
    const result = JSON.parse(stdout)
    expect(result.split_id).toBe('split-1')
    expect(result.extract_error).toContain('Could not download https://example.com/bundle.pdf to crop it: 404')
    expect(fetch).toHaveBeenCalledWith('https://example.com/bundle.pdf', {signal: expect.any(AbortSignal)})
  })

  it('prints a table in a TTY', async () => {
    mockClient()
    const isTTY = process.stdout.isTTY
    process.stdout.isTTY = true
    try {
      await Split.run([file, '-t', 'factura'])
    } finally {
      process.stdout.isTTY = isTTY
    }

    expect(stdout).toContain('Split split-1: 2 segments, 3 pages')
    expect(stdout).toMatch(/INDEX\s+TYPE\s+PAGES\s+CONFIDENCE\s+REGIONS\s+SHARED\s+RESULT/)
    expect(stdout).toMatch(/0\s+factura\s+1-2\s+high\s+-/)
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
