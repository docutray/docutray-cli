import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import DocuTray, {BadRequestError, DSLValidationError} from 'docutray'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {...actual, readFileSync: vi.fn(actual.readFileSync)}
})

vi.mock('../../../../src/client.js', () => ({
  createClient: vi.fn(),
}))

import {createClient} from '../../../../src/client.js'
import TypesRulesTest from '../../../../src/commands/types/rules/test.js'
import {rulesClient, TYPE_ID} from './helpers.js'

const mockCreateClient = vi.mocked(createClient)

const invalidResult = {
  errors: {count: 1, messages: ['total debe ser mayor a 1000']},
  issues: [
    {code: 'VALIDATION_ERROR', field: 'total', message: 'total debe ser mayor a 1000', rule: 'min_total', severity: 'error', source: 'rule'},
  ],
  valid: false,
  warnings: {count: 0, messages: []},
}

const validOn = (referenceDate: string) => ({errors: {count: 0, messages: []}, issues: [], referenceDate, valid: true, warnings: {count: 0, messages: []}})

describe('types rules test', () => {
  let stdoutSpy: ReturnType<typeof vi.spyOn>
  let stderrSpy: ReturnType<typeof vi.spyOn>
  let exitSpy: ReturnType<typeof vi.spyOn>
  let dir: string

  beforeEach(() => {
    vi.clearAllMocks()
    stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    exitSpy = vi.spyOn(TypesRulesTest.prototype, 'exit').mockImplementation(() => {
      throw new Error('EXIT')
    })
    dir = mkdtempSync(join(tmpdir(), 'docutray-rules-'))
  })

  afterEach(() => {
    exitSpy.mockRestore()
    rmSync(dir, {force: true, recursive: true})
  })

  function stdout(): string {
    return stdoutSpy.mock.calls.map((c: any) => c[0]).join('')
  }

  it('validates inline data against the stored rules and exits 0 when valid', async () => {
    const client = rulesClient()
    mockCreateClient.mockReturnValue(client as never)

    await TypesRulesTest.run(['invoice', '--data', '{"total":5}'])

    expect(client.documentTypes.validate).toHaveBeenCalledWith(TYPE_ID, {total: 5}, undefined)
    expect(JSON.parse(stdout()).valid).toBe(true)
    expect(exitSpy).not.toHaveBeenCalled()
  })

  it('tests temporary rules from a file without saving them', async () => {
    const client = rulesClient()
    mockCreateClient.mockReturnValue(client as never)
    const rules = join(dir, 'rules.dsl')
    const data = join(dir, 'data.json')
    writeFileSync(rules, 'field.total greaterThan 1000')
    writeFileSync(data, '{"total":5}')

    await TypesRulesTest.run(['invoice', '--data', data, '--rules', rules])

    expect(client.documentTypes.validate).toHaveBeenCalledWith(TYPE_ID, {total: 5}, {dslRules: 'field.total greaterThan 1000'})
    expect(client.documentTypes.update).not.toHaveBeenCalled()
  })

  it.each(['', ' \n\t'])('rejects empty inline rules %j before calling the API', async (rules) => {
    const client = rulesClient()
    mockCreateClient.mockReturnValue(client as never)

    await expect(TypesRulesTest.run(['invoice', '--data', '{}', '--rules', rules])).rejects.toThrow('EXIT')

    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('The rules are empty'))
    expect(exitSpy).toHaveBeenCalledWith(2)
    expect(mockCreateClient).not.toHaveBeenCalled()
  })

  it('rejects an empty rules file before calling the API', async () => {
    const rules = join(dir, 'empty.dsl')
    writeFileSync(rules, '')

    await expect(TypesRulesTest.run(['invoice', '--data', '{}', '--rules', rules])).rejects.toThrow('EXIT')

    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('The rules are empty'))
    expect(exitSpy).toHaveBeenCalledWith(2)
    expect(mockCreateClient).not.toHaveBeenCalled()
  })

  it('rejects empty rules from stdin before calling the API', async () => {
    const read = vi.mocked(readFileSync).mockReturnValueOnce('')
    try {
      await expect(TypesRulesTest.run(['invoice', '--data', '{}', '--rules', '-'])).rejects.toThrow('EXIT')
      expect(read).toHaveBeenCalledWith(0, 'utf8')
      expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('The rules are empty'))
      expect(exitSpy).toHaveBeenCalledWith(2)
      expect(mockCreateClient).not.toHaveBeenCalled()
    } finally {
      read.mockClear()
    }
  })

  it('outputs the result and exits 1 when the data is invalid', async () => {
    mockCreateClient.mockReturnValue(rulesClient({validate: invalidResult}) as never)

    await expect(TypesRulesTest.run(['invoice', '--data', '{"total":5}'])).rejects.toThrow('EXIT')

    expect(JSON.parse(stdout())).toEqual(invalidResult)
    expect(exitSpy).toHaveBeenCalledWith(1)
  })

  it('rejects invalid JSON data before calling the API', async () => {
    const client = rulesClient()
    mockCreateClient.mockReturnValue(client as never)

    await expect(TypesRulesTest.run(['invoice', '--data', '{not json'])).rejects.toThrow('EXIT')

    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('Invalid --data'))
    expect(client.documentTypes.validate).not.toHaveBeenCalled()
    expect(exitSpy).toHaveBeenCalledWith(2)
  })

  it('fails with file not found when --rules looks like a missing path', async () => {
    const client = rulesClient()
    mockCreateClient.mockReturnValue(client as never)

    await expect(TypesRulesTest.run(['invoice', '--data', '{}', '--rules', 'missing.dsl'])).rejects.toThrow('EXIT')

    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('File not found: missing.dsl'))
    expect(client.documentTypes.validate).not.toHaveBeenCalled()
    expect(exitSpy).toHaveBeenCalledWith(2)
  })

  it('rejects reading both --data and --rules from stdin', async () => {
    mockCreateClient.mockReturnValue(rulesClient() as never)
    await expect(TypesRulesTest.run(['invoice', '--data', '-', '--rules', '-'])).rejects.toThrow('EXIT')
    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('Only one of --data and --rules'))
    expect(exitSpy).toHaveBeenCalledWith(2)
  })

  it('exits 2 when the rules fail to compile', async () => {
    const client = rulesClient()
    const diagnostics = [{column: 13, line: 1, message: 'se esperaba un valor'}]
    client.documentTypes.validate.mockRejectedValue(
      new DSLValidationError(400, {diagnostics, error: 'Invalid DSL rules'}, 'Invalid DSL rules', new Headers(), diagnostics),
    )
    mockCreateClient.mockReturnValue(client as never)

    await expect(TypesRulesTest.run(['invoice', '--data', '{}', '--rules', 'field.total greaterThan'])).rejects.toThrow('EXIT')

    expect(exitSpy).toHaveBeenCalledWith(2)
    expect(exitSpy).not.toHaveBeenCalledWith(1)
  })

  it('exits 2 on an API error', async () => {
    const client = rulesClient()
    client.documentTypes.validate.mockRejectedValue(new Error('Internal server error'))
    mockCreateClient.mockReturnValue(client as never)

    await expect(TypesRulesTest.run(['invoice', '--data', '{}'])).rejects.toThrow('EXIT')

    expect(exitSpy).toHaveBeenCalledWith(2)
  })

  describe('--reference-date', () => {
    it('passes the date with the stored rules, without dslRules', async () => {
      const client = rulesClient({validate: validOn('2024-03-31')})
      mockCreateClient.mockReturnValue(client as never)

      await TypesRulesTest.run(['invoice', '--data', '{"total":5}', '--reference-date', '2024-03-31'])

      expect(client.documentTypes.validate).toHaveBeenCalledWith(TYPE_ID, {total: 5}, {referenceDate: '2024-03-31'})
    })

    it('passes the date together with --rules', async () => {
      const client = rulesClient({validate: validOn('2024-02-29')})
      mockCreateClient.mockReturnValue(client as never)

      await TypesRulesTest.run(['invoice', '--data', '{}', '--rules', 'field.total greaterThan 0', '--reference-date', '2024-02-29'])

      expect(client.documentTypes.validate).toHaveBeenCalledWith(TYPE_ID, {}, {dslRules: 'field.total greaterThan 0', referenceDate: '2024-02-29'})
    })

    it('sends the date as a query parameter and the data alone as the body (real SDK)', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify({errors: {count: 0, messages: []}, issues: [], referenceDate: '2024-03-31', valid: true, warnings: {count: 0, messages: []}}), {
          headers: {'content-type': 'application/json'},
        }),
      )
      try {
        mockCreateClient.mockReturnValue(new DocuTray({apiKey: 'test-key', baseURL: 'https://api.example.test', maxRetries: 0}) as never)

        await TypesRulesTest.run([TYPE_ID, '--data', '{"total":5}', '--reference-date', '2024-03-31'])

        const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit]
        const parsed = new URL(url)
        expect(parsed.pathname).toBe(`/api/document-types/${TYPE_ID}/validate`)
        expect(parsed.searchParams.get('referenceDate')).toBe('2024-03-31')
        expect(parsed.searchParams.get('dryRun')).toBe('false')
        expect(JSON.parse(init.body as string)).toEqual({total: 5})
        expect(JSON.parse(stdout()).referenceDate).toBe('2024-03-31')
      } finally {
        fetchSpy.mockRestore()
      }
    })

    it.each(['31/03/2024', '2024-02-30', ''])('leaves %j to the API and shows its 400 with exit 2', async (date) => {
      const client = rulesClient()
      const body = {error: 'referenceDate must be a valid YYYY-MM-DD date'}
      client.documentTypes.validate.mockRejectedValue(new BadRequestError(400, body, body.error, new Headers()))
      mockCreateClient.mockReturnValue(client as never)

      await expect(TypesRulesTest.run(['invoice', '--data', '{}', '--reference-date', date])).rejects.toThrow('EXIT')

      expect(client.documentTypes.validate).toHaveBeenCalledWith(TYPE_ID, {}, {referenceDate: date})
      const written = stderrSpy.mock.calls.map((c: any) => String(c[0])).find((line: string) => line.startsWith('{'))
      expect(JSON.parse(written)).toEqual({error: 'referenceDate must be a valid YYYY-MM-DD date', status: 400})
      expect(stdout()).toBe('')
      expect(exitSpy).toHaveBeenCalledWith(2)
    })

    it.each([
      ['without referenceDate (API that predates it)', invalidResult, 'the API reported no referenceDate'],
      ['with another referenceDate', {...invalidResult, referenceDate: '2026-12-04'}, 'the API reported referenceDate 2026-12-04'],
    ])('fails with exit 2 and no result when the response comes %s', async (_name, response, reported) => {
      mockCreateClient.mockReturnValue(rulesClient({validate: response}) as never)

      await expect(TypesRulesTest.run(['invoice', '--data', '{}', '--reference-date', '2024-03-31', '--json'])).rejects.toThrow('EXIT')

      const written = stderrSpy.mock.calls.map((c: any) => String(c[0])).find((line: string) => line.startsWith('{'))
      const err = JSON.parse(written).error as string
      expect(err).toContain('--reference-date 2024-03-31 was not applied')
      expect(err).toContain(reported)
      expect(err).toContain('may not support referenceDate')
      expect(stdout()).toBe('')
      expect(exitSpy).toHaveBeenCalledWith(2)
      expect(exitSpy).not.toHaveBeenCalledWith(1)
    })

    it('keeps referenceDate in the JSON output', async () => {
      const result = {...invalidResult, referenceDate: '2024-03-31'}
      mockCreateClient.mockReturnValue(rulesClient({validate: result}) as never)

      await expect(TypesRulesTest.run(['invoice', '--data', '{}', '--reference-date', '2024-03-31', '--json'])).rejects.toThrow('EXIT')

      expect(JSON.parse(stdout())).toEqual(result)
    })
  })

  describe('dryRun query parameter (real SDK)', () => {
    let fetchSpy: ReturnType<typeof vi.spyOn>

    function respond(result: unknown) {
      fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify(result), {headers: {'content-type': 'application/json'}}),
      )
      mockCreateClient.mockReturnValue(new DocuTray({apiKey: 'test-key', baseURL: 'https://api.example.test', maxRetries: 0}) as never)
    }

    function sent(): {body: unknown; query: URLSearchParams} {
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit]
      const parsed = new URL(url)
      expect(parsed.pathname).toBe(`/api/document-types/${TYPE_ID}/validate`)
      return {body: JSON.parse(init.body as string), query: parsed.searchParams}
    }

    afterEach(() => {
      fetchSpy?.mockRestore()
    })

    it('sends dryRun=true and the {data, dslRules} envelope with --rules', async () => {
      respond(validOn('2026-12-07'))

      await TypesRulesTest.run([TYPE_ID, '--data', '{"total":5}', '--rules', 'field.total greaterThan 0'])

      const {body, query} = sent()
      expect(query.get('dryRun')).toBe('true')
      expect(query.has('referenceDate')).toBe(false)
      expect(body).toEqual({data: {total: 5}, dslRules: 'field.total greaterThan 0'})
      expect(JSON.parse(stdout()).valid).toBe(true)
      expect(exitSpy).not.toHaveBeenCalled()
    })

    it('sends dryRun=false and the data alone as the body without --rules', async () => {
      respond(validOn('2026-12-07'))

      await TypesRulesTest.run([TYPE_ID, '--data', '{"total":5}'])

      const {body, query} = sent()
      expect(query.get('dryRun')).toBe('false')
      expect(body).toEqual({total: 5})
    })

    it('validates a document shaped like {data, dslRules} as a document without --rules', async () => {
      respond(validOn('2026-12-07'))
      const data = join(dir, 'envelope-shaped.json')
      const document = {data: {total: 5}, dslRules: 'field.total greaterThan 1000'}
      writeFileSync(data, JSON.stringify(document))

      await TypesRulesTest.run([TYPE_ID, '--data', data])

      const {body, query} = sent()
      expect(query.get('dryRun')).toBe('false')
      expect(body).toEqual(document)
      expect(Object.keys(body as object).sort()).toEqual(['data', 'dslRules'])
    })

    it.each([
      ['with --rules', ['--rules', 'field.total greaterThan 0'], 'true', {data: {total: 5}, dslRules: 'field.total greaterThan 0'}],
      ['without --rules', [], 'false', {total: 5}],
    ])('combines dryRun and referenceDate %s', async (_name, extra, dryRun, expectedBody) => {
      respond(validOn('2024-03-31'))

      await TypesRulesTest.run([TYPE_ID, '--data', '{"total":5}', ...extra, '--reference-date', '2024-03-31'])

      const {body, query} = sent()
      expect(query.get('dryRun')).toBe(dryRun)
      expect(query.get('referenceDate')).toBe('2024-03-31')
      expect(body).toEqual(expectedBody)
      expect(JSON.parse(stdout()).referenceDate).toBe('2024-03-31')
    })

    it.each([
      ['with --rules', ['--rules', 'field.total greaterThan 1000'], 'true'],
      ['without --rules', [], 'false'],
    ])('keeps exit 1 for invalid data %s', async (_name, extra, dryRun) => {
      respond(invalidResult)

      await expect(TypesRulesTest.run([TYPE_ID, '--data', '{"total":5}', ...extra])).rejects.toThrow('EXIT')

      expect(sent().query.get('dryRun')).toBe(dryRun)
      expect(JSON.parse(stdout())).toEqual(invalidResult)
      expect(exitSpy).toHaveBeenCalledWith(1)
    })

    it('still fails with exit 2 when the API does not apply --reference-date', async () => {
      respond(invalidResult)

      await expect(TypesRulesTest.run([TYPE_ID, '--data', '{}', '--rules', 'field.total greaterThan 0', '--reference-date', '2024-03-31'])).rejects.toThrow('EXIT')

      expect(sent().query.get('dryRun')).toBe('true')
      expect(stdout()).toBe('')
      expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('--reference-date 2024-03-31 was not applied'))
      expect(exitSpy).toHaveBeenCalledWith(2)
    })
  })

  it('exits 2 when --data is missing', async () => {
    await expect(TypesRulesTest.run(['invoice'])).rejects.toThrow('EXIT')
    expect(exitSpy).toHaveBeenCalledWith(2)
  })

  describe('in a TTY', () => {
    let originalStdoutTTY: boolean | undefined

    beforeEach(() => {
      originalStdoutTTY = process.stdout.isTTY
      Object.defineProperty(process.stdout, 'isTTY', {value: true, writable: true})
    })

    afterEach(() => {
      Object.defineProperty(process.stdout, 'isTTY', {value: originalStdoutTTY, writable: true})
    })

    it('shows each issue', async () => {
      mockCreateClient.mockReturnValue(rulesClient({validate: invalidResult}) as never)

      await expect(TypesRulesTest.run(['invoice', '--data', '{"total":5}'])).rejects.toThrow('EXIT')

      expect(stdout()).toContain('Validation:  ✗ invalid (1 error, 0 warnings)')
      expect(stdout()).toContain('✗ total: total debe ser mayor a 1000 [VALIDATION_ERROR, rule: min_total]')
    })

    it('shows the requested date that stood for today', async () => {
      mockCreateClient.mockReturnValue(rulesClient({validate: {...invalidResult, referenceDate: '2024-03-31'}}) as never)

      await expect(TypesRulesTest.run(['invoice', '--data', '{}', '--reference-date', '2024-03-31'])).rejects.toThrow('EXIT')

      expect(stdout()).toMatch(/^Today: {7}2024-03-31 \(--reference-date\)\nValidation: {2}✗ invalid/)
    })

    it('labels the date as the current UTC date without --reference-date', async () => {
      const valid = {errors: {count: 0, messages: []}, issues: [], referenceDate: '2026-12-04', valid: true, warnings: {count: 0, messages: []}}
      mockCreateClient.mockReturnValue(rulesClient({validate: valid}) as never)

      await TypesRulesTest.run(['invoice', '--data', '{}'])

      expect(stdout()).toContain('Today:       2026-12-04 (current UTC date)\n')
    })

    it('fails in a TTY too when the API does not apply the requested date', async () => {
      mockCreateClient.mockReturnValue(rulesClient({validate: validOn('2026-12-04')}) as never)

      await expect(TypesRulesTest.run(['invoice', '--data', '{}', '--reference-date', '2024-03-31'])).rejects.toThrow('EXIT')

      expect(stdout()).toBe('')
      expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('--reference-date 2024-03-31 was not applied'))
      expect(exitSpy).toHaveBeenCalledWith(2)
    })

    it('shows no Today line when the API does not send referenceDate (no --reference-date)', async () => {
      mockCreateClient.mockReturnValue(rulesClient({validate: invalidResult}) as never)

      await expect(TypesRulesTest.run(['invoice', '--data', '{}'])).rejects.toThrow('EXIT')

      expect(stdout()).not.toContain('Today:')
      expect(stdout()).toMatch(/^Validation:/)
    })

    it('falls back to the summaries when the API sends no issues', async () => {
      const legacy = {errors: {count: 1, messages: ['falta total']}, warnings: {count: 1, messages: ['fecha antigua']}}
      mockCreateClient.mockReturnValue(rulesClient({validate: legacy}) as never)

      await expect(TypesRulesTest.run(['invoice', '--data', '{}'])).rejects.toThrow('EXIT')

      expect(stdout()).toContain('Validation:  ✗ invalid (1 error, 1 warning)')
      expect(stdout()).toContain('  ✗ falta total\n')
      expect(stdout()).toContain('  ⚠ fecha antigua')
    })
  })
})
