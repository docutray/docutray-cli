import {describe, expect, it, vi, beforeEach} from 'vitest'

// Mock modules before imports
vi.mock('../../../src/client.js', () => ({
  createClient: vi.fn(),
}))

vi.mock('node:fs', () => ({
  existsSync: vi.fn(() => true),
  readFileSync: vi.fn(() => Buffer.from('fake-pdf-content')),
  statSync: vi.fn(() => ({isDirectory: () => false})),
}))

import {existsSync} from 'node:fs'
import {createClient} from '../../../src/client.js'
import StepsRun from '../../../src/commands/steps/run.js'

const mockCreateClient = vi.mocked(createClient)
const mockExistsSync = vi.mocked(existsSync)

function mockClient(waitResult: Record<string, unknown> = {execution_id: 'exec-1', status: 'SUCCESS', data: {key: 'value'}}) {
  const mockWait = vi.fn().mockResolvedValue(waitResult)
  const initialStatus = {id: 'exec-1', status: 'ENQUEUED', step_id: 'my-step', step_name: 'My step', wait: mockWait}
  const client = {
    steps: {
      runAsync: vi.fn().mockResolvedValue(initialStatus),
    },
  }
  mockCreateClient.mockReturnValue(client as any)
  return {client, mockWait, initialStatus}
}

describe('steps run', () => {
  let stderrSpy: ReturnType<typeof vi.spyOn>
  let stdoutSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.clearAllMocks()
    stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
  })

  it('runs a step with a local file and polls to completion', async () => {
    const {client} = mockClient()

    await StepsRun.run(['my-step', 'invoice.pdf'])

    expect(client.steps.runAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        stepId: 'my-step',
        filename: 'invoice.pdf',
      }),
    )
    expect(stdoutSpy).toHaveBeenCalledWith(
      expect.stringContaining('"status": "SUCCESS"'),
    )
  })

  it('runs a step with a URL', async () => {
    const {client} = mockClient()

    await StepsRun.run(['my-step', 'https://example.com/doc.pdf'])

    expect(client.steps.runAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        stepId: 'my-step',
        url: 'https://example.com/doc.pdf',
      }),
    )
  })

  it('passes metadata when provided', async () => {
    const {client} = mockClient()

    await StepsRun.run(['my-step', 'doc.pdf', '--metadata', '{"key":"value"}'])

    expect(client.steps.runAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        documentMetadata: {key: 'value'},
      }),
    )
  })

  it('warns that --webhook-url has no effect and does not send it', async () => {
    const {client} = mockClient()

    await StepsRun.run(['my-step', 'doc.pdf', '--webhook-url', 'https://hook.example.com'])

    expect(stderrSpy).toHaveBeenCalledWith(
      JSON.stringify({warning: '--webhook-url has no effect and will be removed; webhooks are configured per organization'}) + '\n',
    )
    expect(client.steps.runAsync).toHaveBeenCalledWith(expect.not.objectContaining({webhookUrl: expect.anything()}))
  })

  it('returns immediately with --no-wait', async () => {
    const {mockWait} = mockClient()

    await StepsRun.run(['my-step', 'doc.pdf', '--no-wait'])

    expect(mockWait).not.toHaveBeenCalled()
    expect(stdoutSpy).toHaveBeenCalledWith(
      expect.stringContaining('"status": "ENQUEUED"'),
    )
  })

  it('outputs error when no API key is configured', async () => {
    mockCreateClient.mockImplementation(() => {
      throw new Error('No API key configured. Run "docutray login" or set DOCUTRAY_API_KEY environment variable.')
    })

    const exitSpy = vi.spyOn(StepsRun.prototype, 'exit').mockImplementation(() => {
      throw new Error('EXIT')
    })

    await expect(StepsRun.run(['my-step', 'doc.pdf'])).rejects.toThrow('EXIT')

    expect(stderrSpy).toHaveBeenCalledWith(
      expect.stringContaining('No API key configured'),
    )
    expect(exitSpy).toHaveBeenCalledWith(1)
    exitSpy.mockRestore()
  })

  it('emits status updates to stderr during polling', async () => {
    const waitResult = {execution_id: 'exec-1', status: 'SUCCESS', data: {key: 'value'}}
    const mockWait = vi.fn().mockImplementation(async (options: {onStatus: (s: {status: string}) => void}) => {
      options.onStatus({status: 'PROCESSING'})
      options.onStatus({status: 'PROCESSING'})
      return waitResult
    })
    const initialStatus = {id: 'exec-1', status: 'ENQUEUED', step_id: 'my-step', step_name: 'My step', wait: mockWait}
    mockCreateClient.mockReturnValue({
      steps: {runAsync: vi.fn().mockResolvedValue(initialStatus)},
    } as any)

    await StepsRun.run(['my-step', 'doc.pdf'])

    expect(stderrSpy).toHaveBeenCalledWith('{"executionId":"exec-1","status":"ENQUEUED"}\n')
    expect(stderrSpy).toHaveBeenCalledWith('{"executionId":"exec-1","status":"PROCESSING"}\n')
    expect(stdoutSpy).toHaveBeenCalledWith(
      expect.stringContaining('"status": "SUCCESS"'),
    )
  })

  it('exits with 1 when the execution ends in ERROR, and keeps the result on stdout', async () => {
    const result = {execution_id: 'exec-1', status: 'ERROR', error: {message: 'Unreadable document', phase: 'parse'}}
    mockClient(result)

    try {
      await StepsRun.run(['my-step', 'doc.pdf'])

      expect(process.exitCode).toBe(1)
    } finally {
      process.exitCode = undefined
    }

    expect(JSON.parse(stdoutSpy.mock.calls.map((c: any) => c[0]).join(''))).toEqual(result)
    expect(JSON.parse(stderrSpy.mock.calls.at(-1)![0] as string)).toEqual({
      error: 'Execution exec-1 failed: Unreadable document',
    })
  })

  it('names the execution when the polling times out', async () => {
    const {mockWait} = mockClient()
    mockWait.mockRejectedValue(new Error('Polling timed out after 300000ms'))
    const exitSpy = vi.spyOn(StepsRun.prototype, 'exit').mockImplementation(() => {
      throw new Error('EXIT')
    })

    await expect(StepsRun.run(['my-step', 'doc.pdf'])).rejects.toThrow('EXIT')

    expect(exitSpy).toHaveBeenCalledWith(1)
    expect(JSON.parse(stderrSpy.mock.calls.at(-1)![0] as string).error).toBe(
      'Polling timed out after 300000ms (executionId: exec-1). Check it later with "docutray steps status exec-1".',
    )
    exitSpy.mockRestore()
  })

  it('outputs error to stderr on failure', async () => {
    mockCreateClient.mockReturnValue({
      steps: {
        runAsync: vi.fn().mockRejectedValue(new Error('Step not found')),
      },
    } as any)

    const exitSpy = vi.spyOn(StepsRun.prototype, 'exit').mockImplementation(() => {
      throw new Error('EXIT')
    })

    await expect(StepsRun.run(['bad-step', 'doc.pdf'])).rejects.toThrow('EXIT')

    expect(stderrSpy).toHaveBeenCalledWith(
      expect.stringContaining('Step not found'),
    )
    expect(exitSpy).toHaveBeenCalledWith(1)
    exitSpy.mockRestore()
  })

  it('rejects malformed JSON in --metadata', async () => {
    mockClient()
    const exitSpy = vi.spyOn(StepsRun.prototype, 'exit').mockImplementation(() => {
      throw new Error('EXIT')
    })

    await expect(StepsRun.run(['my-step', 'doc.pdf', '--metadata', 'not-json'])).rejects.toThrow('EXIT')
    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('Invalid JSON in --metadata'))
    exitSpy.mockRestore()
  })

  it('rejects nonexistent source file', async () => {
    mockClient()
    mockExistsSync.mockReturnValue(false)
    const exitSpy = vi.spyOn(StepsRun.prototype, 'exit').mockImplementation(() => {
      throw new Error('EXIT')
    })

    await expect(StepsRun.run(['my-step', 'nonexistent.pdf'])).rejects.toThrow('EXIT')
    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('File not found: nonexistent.pdf'))
    exitSpy.mockRestore()
  })
})
