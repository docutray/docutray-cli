import {describe, expect, it, vi, beforeEach} from 'vitest'

vi.mock('../../src/client.js', () => ({
  createClient: vi.fn(),
}))

vi.mock('node:fs', () => ({
  existsSync: vi.fn(() => true),
  readFileSync: vi.fn(() => Buffer.from('fake-pdf-content')),
  statSync: vi.fn(() => ({isDirectory: () => false})),
}))

import {existsSync, statSync} from 'node:fs'
import {createClient} from '../../src/client.js'
import Convert from '../../src/commands/convert.js'

const mockCreateClient = vi.mocked(createClient)
const mockExistsSync = vi.mocked(existsSync)
const mockStatSync = vi.mocked(statSync)

function mockClient() {
  const mockWait = vi.fn().mockResolvedValue({conversion_id: 'conv_abc123', status: 'SUCCESS', data: {}, validation: null})
  const client = {
    convert: {
      run: vi.fn().mockResolvedValue({data: {}, validation: null}),
      runAsync: vi.fn().mockResolvedValue({
        conversion_id: 'conv_abc123',
        status: 'ENQUEUED',
        status_url: '/api/convert-async/status/conv_abc123',
        wait: mockWait,
      }),
    },
  }
  mockCreateClient.mockReturnValue(client as any)
  return {...client, mockWait}
}

describe('convert validation', () => {
  let stderrSpy: ReturnType<typeof vi.spyOn>
  let stdoutSpy: ReturnType<typeof vi.spyOn>
  let exitSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.clearAllMocks()
    mockExistsSync.mockReturnValue(true)
    mockStatSync.mockReturnValue({isDirectory: () => false} as any)
    stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    exitSpy = vi.spyOn(Convert.prototype, 'exit').mockImplementation(() => {
      throw new Error('EXIT')
    })
  })

  it('rejects malformed JSON in --metadata', async () => {
    mockClient()
    await expect(Convert.run(['file.pdf', '-t', 'inv', '--metadata', '{"bad'])).rejects.toThrow('EXIT')
    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('Invalid JSON in --metadata'))
    exitSpy.mockRestore()
  })

  it('warns that --webhook-url has no effect and does not send it', async () => {
    const client = mockClient()
    await Convert.run(['file.pdf', '-t', 'inv', '--webhook-url', 'https://example.com/hook'])
    expect(stderrSpy).toHaveBeenCalledWith(
      JSON.stringify({warning: '--webhook-url has no effect and will be removed; webhooks are configured per organization'}) + '\n',
    )
    expect(client.convert.run).toHaveBeenCalledWith(expect.not.objectContaining({webhookUrl: expect.anything()}))
  })

  it('does not warn when --webhook-url is omitted', async () => {
    mockClient()
    await Convert.run(['file.pdf', '-t', 'inv'])
    const stderr = stderrSpy.mock.calls.map((c: any) => c[0]).join('')
    expect(stderr).not.toContain('webhook-url')
  })

  it('rejects nonexistent source file', async () => {
    mockClient()
    mockExistsSync.mockReturnValue(false)
    await expect(Convert.run(['nonexistent.pdf', '-t', 'inv'])).rejects.toThrow('EXIT')
    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('File not found: nonexistent.pdf'))
    exitSpy.mockRestore()
  })

  it('rejects directory as source', async () => {
    mockClient()
    mockExistsSync.mockReturnValue(true)
    mockStatSync.mockReturnValue({isDirectory: () => true} as any)
    await expect(Convert.run(['./some-dir', '-t', 'inv'])).rejects.toThrow('EXIT')
    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('Expected a file, got a directory'))
    exitSpy.mockRestore()
  })

  it('accepts URL source without file check', async () => {
    const client = mockClient()
    await Convert.run(['https://example.com/doc.pdf', '-t', 'inv'])
    expect(client.convert.run).toHaveBeenCalledWith(expect.objectContaining({url: 'https://example.com/doc.pdf'}))
  })
})

describe('convert --async', () => {
  let stderrSpy: ReturnType<typeof vi.spyOn>
  let stdoutSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.clearAllMocks()
    mockExistsSync.mockReturnValue(true)
    mockStatSync.mockReturnValue({isDirectory: () => false} as any)
    stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
  })

  it('prints conversion_id to stderr after runAsync', async () => {
    mockClient()
    await Convert.run(['file.pdf', '-t', 'inv', '--async', '--json'])
    expect(stderrSpy).toHaveBeenCalledWith(
      expect.stringContaining('conv_abc123'),
    )
  })

  it('passes --timeout value to wait() in milliseconds', async () => {
    const {mockWait} = mockClient()
    await Convert.run(['file.pdf', '-t', 'inv', '--async', '--timeout', '600', '--json'])
    expect(mockWait).toHaveBeenCalledWith(
      expect.objectContaining({timeout: 600_000}),
    )
  })

  it('uses default 300s timeout', async () => {
    const {mockWait} = mockClient()
    await Convert.run(['file.pdf', '-t', 'inv', '--async', '--json'])
    expect(mockWait).toHaveBeenCalledWith(
      expect.objectContaining({timeout: 300_000}),
    )
  })

  it('enriches timeout error with conversion_id', async () => {
    const client = mockClient()
    client.mockWait.mockRejectedValue(new Error('Polling timed out'))

    const exitSpy = vi.spyOn(Convert.prototype, 'exit').mockImplementation(() => {
      throw new Error('EXIT')
    })

    await expect(Convert.run(['file.pdf', '-t', 'inv', '--async', '--json'])).rejects.toThrow('EXIT')
    expect(stderrSpy).toHaveBeenCalledWith(
      expect.stringContaining('docutray convert status conv_abc123'),
    )
    exitSpy.mockRestore()
  })

  it('prints TTY format with conversion_id when stderr is TTY', async () => {
    const originalIsTTY = process.stderr.isTTY
    process.stderr.isTTY = true
    try {
      mockClient()
      await Convert.run(['file.pdf', '-t', 'inv', '--async'])
      const stderrCalls = stderrSpy.mock.calls.map((c: any) => c[0] as string)
      const ttyCall = stderrCalls.find((s: string) => s.includes('⟳ Conversion conv_abc123:'))
      expect(ttyCall).toBeDefined()
    } finally {
      process.stderr.isTTY = originalIsTTY
    }
  })

  it('rethrows non-timeout errors without wrapping', async () => {
    const client = mockClient()
    const apiError = Object.assign(new Error('Forbidden'), {statusCode: 403, body: {error: 'Forbidden'}, requestId: 'req-1'})
    client.mockWait.mockRejectedValue(apiError)

    const exitSpy = vi.spyOn(Convert.prototype, 'exit').mockImplementation(() => {
      throw new Error('EXIT')
    })

    await expect(Convert.run(['file.pdf', '-t', 'inv', '--async', '--json'])).rejects.toThrow('EXIT')
    // Verify outputError received the original error with its properties intact
    expect(stderrSpy).toHaveBeenCalledWith(
      expect.stringContaining('Forbidden'),
    )
    expect(stderrSpy).toHaveBeenCalledWith(
      expect.stringContaining('req-1'),
    )
    exitSpy.mockRestore()
  })

  it('keeps validation inside the JSON when piped', async () => {
    const client = mockClient()
    const validation = {valid: true, errors: [], warnings: []}
    client.convert.run.mockResolvedValue({data: {total: 1}, validation})

    await Convert.run(['file.pdf', '-t', 'inv'])

    const output = JSON.parse(stdoutSpy.mock.calls.map((c: any) => c[0]).join(''))
    expect(output).toEqual({data: {total: 1}, validation})
  })

  it('shows the validation as a block after the result in a TTY', async () => {
    const original = process.stdout.isTTY
    Object.defineProperty(process.stdout, 'isTTY', {value: true, writable: true})
    try {
      const client = mockClient()
      client.convert.run.mockResolvedValue({
        data: {total: 1},
        validation: {
          valid: false,
          errors: [{field: 'total', code: 'VALIDATION_ERROR', message: 'total muy bajo', severity: 'error', source: 'rule', rule: 'min_total'}],
          warnings: [],
        },
      })

      await Convert.run(['file.pdf', '-t', 'inv'])

      const output = stdoutSpy.mock.calls.map((c: any) => c[0]).join('')
      expect(output).toContain('"total": 1')
      expect(output).not.toContain('"validation"')
      expect(output).toContain('Validation:  \u2717 invalid (1 error, 0 warnings)')
      expect(output).toContain('\u2717 total: total muy bajo [VALIDATION_ERROR, rule: min_total]')
    } finally {
      Object.defineProperty(process.stdout, 'isTTY', {value: original, writable: true})
    }
  })

  it('exits with 1 when the conversion ends in ERROR, and keeps the result on stdout', async () => {
    const client = mockClient()
    const result = {conversion_id: 'conv_abc123', status: 'ERROR', data: null, error: 'Unreadable document'}
    client.mockWait.mockResolvedValue(result)

    try {
      await Convert.run(['file.pdf', '-t', 'inv', '--async', '--json'])

      expect(process.exitCode).toBe(1)
    } finally {
      process.exitCode = undefined
    }

    expect(JSON.parse(stdoutSpy.mock.calls.map((c: any) => c[0]).join(''))).toEqual(result)
    expect(JSON.parse(stderrSpy.mock.calls.at(-1)![0] as string)).toEqual({
      error: 'Conversion conv_abc123 failed: Unreadable document',
    })
  })

  it('includes conversion_id in JSON status output', async () => {
    const client = mockClient()
    client.mockWait.mockImplementation(async (opts: any) => {
      opts.onStatus({status: 'PROCESSING'})
      return {conversion_id: 'conv_abc123', status: 'SUCCESS', data: {}, validation: null}
    })

    await Convert.run(['file.pdf', '-t', 'inv', '--async', '--json'])

    const statusCalls = stderrSpy.mock.calls.map((c: any) => c[0] as string)
    const jsonStatusCall = statusCalls.find((s: string) => s.includes('PROCESSING') && s.includes('conversionId'))
    expect(jsonStatusCall).toBeDefined()
    const parsed = JSON.parse(jsonStatusCall!)
    expect(parsed).toEqual({conversionId: 'conv_abc123', status: 'PROCESSING'})
  })
})
