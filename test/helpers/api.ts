import {createServer, type Server} from 'node:http'
import type {AddressInfo} from 'node:net'

/** What the simulated API answers to jobs: conversions, identifications, steps and splits. */
export type Outcome = 'ERROR' | 'SUCCESS'

const PREFIX = 'acme_'
const PUBLIC_CODES = ['electronic_invoice', 'invoice', 'receipt', 'contract', 'factura', 'boleta']
const DRAFT = 'acme_draft'
const OWN_CODES = ['acme_invoice', DRAFT]

class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

/** A document type ID with the format the CLI recognizes, derived from its code. */
const idOf = (code: string): string => `c${Buffer.from(code).toString('hex').slice(0, 24).padEnd(24, '0')}`

function documentType(code: string, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    codeType: code,
    conversionMode: 'json',
    conversionSpec: {columns: [{header: 'Total', jsonPath: '$.total'}]},
    description: '',
    dslRules: 'field.total greaterThan 0',
    id: idOf(code),
    isDraft: code === DRAFT,
    isPublic: !code.startsWith(PREFIX),
    jsonSchema: {properties: {total: {type: 'number'}}, type: 'object'},
    name: code,
    ...fields,
  }
}

function requireKnown(code: unknown): string {
  // The answer for a code that does not exist and for a draft is the same
  if (code === DRAFT || ![...PUBLIC_CODES, ...OWN_CODES].includes(String(code))) {
    throw new ApiError(403, `You do not have permission to use the document type: ${code}`)
  }

  return String(code)
}

/** The fields the API reads. Anything else in the request is rejected, so a wrong name does not pass. */
const DOCUMENT_FIELDS = new Set([
  'document_metadata',
  'document_type_code',
  'document_type_code_options',
  'image',
  'image_base64',
  'image_content_type',
  'image_url',
])

async function readDocument(request: Request): Promise<Record<string, unknown>> {
  const isJson = request.headers.get('content-type')?.startsWith('application/json')
  const body = isJson ? await request.json() as Record<string, unknown> : Object.fromEntries(await request.formData())
  for (const field of Object.keys(body)) {
    if (!DOCUMENT_FIELDS.has(field)) throw new ApiError(400, `Unknown field: ${field}`)
  }

  if (!body.image && !body.image_url && !body.image_base64) throw new ApiError(400, 'No document')
  return body
}

function options(body: Record<string, unknown>): string[] {
  const value = body.document_type_code_options
  const codes = (typeof value === 'string' ? JSON.parse(value) : value) as string[]
  return codes.map((code) => requireKnown(code))
}

const segment = (index: number, code: string, start: number, end: number): Record<string, unknown> => ({
  document_type: {code, confidence_level: 'high', evidence: null, name: code},
  flags: {multiple_documents_on_page: false},
  index,
  pages: {end, start},
  regions: null,
})

async function respond(request: Request, outcome: Outcome): Promise<unknown> {
  const url = new URL(request.url)
  const {pathname: path} = url
  const key = `${request.method} ${path}`
  if (!request.headers.get('authorization')?.startsWith('Bearer ')) throw new ApiError(401, 'Unauthorized')

  const failed = outcome === 'ERROR'
  const data = {total: 100}
  const matches = {
    alternatives: [{code: 'receipt', confidence: 0.12, name: 'Receipt'}],
    document_type: {code: 'electronic_invoice', confidence: 0.95, name: 'Electronic Invoice'},
  }

  if (key === 'POST /api/convert') {
    requireKnown((await readDocument(request)).document_type_code)
    if (failed) throw new ApiError(500, 'Unreadable document')
    return {data, validation: {errors: [], valid: true, warnings: []}}
  }

  if (key === 'POST /api/convert-async') {
    requireKnown((await readDocument(request)).document_type_code)
    return {conversion_id: 'conv_abc123', status: 'ENQUEUED', status_url: '/api/convert-async/status/conv_abc123'}
  }

  if (path.startsWith('/api/convert-async/status/')) {
    const conversion_id = path.split('/').pop()
    return failed
      ? {conversion_id, error: 'Unreadable document', status: 'ERROR'}
      : {conversion_id, data, status: 'SUCCESS'}
  }

  if (key === 'POST /api/identify') {
    options(await readDocument(request))
    return matches
  }

  if (key === 'POST /api/identify-async') {
    options(await readDocument(request))
    return {id: 'iden_1', status: 'ENQUEUED'}
  }

  if (path.startsWith('/api/identify-async/status/')) {
    return failed ? {error: 'Unreadable document', id: 'iden_1', status: 'ERROR'} : {id: 'iden_1', status: 'SUCCESS', ...matches}
  }

  if (request.method === 'POST' && path.startsWith('/api/steps-async/')) {
    await readDocument(request)
    return {id: 'exec_abc123', status: 'ENQUEUED', step_id: path.split('/').pop(), step_name: 'Extract fields'}
  }

  if (path.startsWith('/api/steps-async/status/')) {
    const execution_id = path.split('/').pop()
    return failed
      ? {error: {message: 'Unreadable document'}, execution_id, status: 'ERROR'}
      : {data, execution_id, status: 'SUCCESS'}
  }

  if (key === 'POST /api/split-async') {
    const codes = options(await readDocument(request))
    return {split_id: `split-${codes.join('-')}`, status: 'ENQUEUED', status_url: ''}
  }

  if (path.startsWith('/api/split-async/status/')) {
    const split_id = path.split('/').pop()!
    const segments = split_id.endsWith('-boleta') && split_id.includes('factura')
      ? [segment(0, 'factura', 1, 2), segment(1, 'boleta', 3, 3)]
      : [segment(0, 'boleta', 1, 1)]
    return {page_count: 3, segments, split_id, status: 'SUCCESS'}
  }

  if (key === 'GET /api/document-types') {
    const search = url.searchParams.get('search') ?? ''
    const limit = Number(url.searchParams.get('limit') ?? 20)
    const page = Number(url.searchParams.get('page') ?? 1)
    if (limit > 100) throw new ApiError(400, 'limit must be at most 100')
    const all = [...PUBLIC_CODES, ...OWN_CODES].filter((code) => code.includes(search))
    // The list leaves out the schema and the rules
    const items = all.map((code) => documentType(code, {dslRules: undefined, jsonSchema: undefined}))
    return {data: items.slice((page - 1) * limit, page * limit), pagination: {limit, page, total: all.length}}
  }

  if (key === 'POST /api/document-types') {
    const body = await request.json() as Record<string, unknown>
    const code = String(body.codeType)
    if (!/^[a-z0-9_]+$/.test(code)) throw new ApiError(400, `Invalid code: ${code}`)
    // The response leaves out the schema, the hints and the conversion settings
    const {codeType, description, dslRules, id, isDraft, isPublic, name} = documentType(code.startsWith(PREFIX) ? code : PREFIX + code, {
      description: body.description,
      dslRules: body.dslRules ?? null,
      isDraft: body.isDraft ?? true,
      name: body.name,
    })
    return {data: {codeType, description, dslRules, id, isDraft, isPublic, name, status: isDraft ? 'DRAFT' : 'PUBLISHED'}}
  }

  const [, id, action] = /^\/api\/document-types\/([^/]+)(?:\/(validate))?$/.exec(path) ?? []
  const code = [...PUBLIC_CODES, ...OWN_CODES].find((candidate) => idOf(candidate) === id)
  if (code && action) {
    return {
      errors: {count: 0, messages: []},
      issues: [],
      referenceDate: url.searchParams.get('referenceDate') ?? '2026-01-01',
      valid: true,
      warnings: {count: 0, messages: []},
    }
  }

  if (code && request.method === 'GET') return {data: documentType(code)}
  if (code && request.method === 'PUT') {
    if (!code.startsWith(PREFIX)) throw new ApiError(403, 'Public document types cannot be modified')
    return {data: documentType(code, await request.json() as Record<string, unknown>)}
  }

  throw new ApiError(404, `Not found: ${key}`)
}

/** Starts a local server that answers as the DocuTray API does. */
export async function startApi(outcome: Outcome): Promise<{close: () => void; url: string}> {
  const server: Server = createServer(async (incoming, outgoing) => {
    const chunks: Buffer[] = []
    for await (const chunk of incoming) chunks.push(chunk as Buffer)
    const request = new Request(`http://api.test${incoming.url}`, {
      body: chunks.length > 0 ? Buffer.concat(chunks) : undefined,
      headers: incoming.headers as Record<string, string>,
      method: incoming.method,
    })
    let status = 200
    let body: unknown
    try {
      body = await respond(request, outcome)
    } catch (error) {
      status = error instanceof ApiError ? error.status : 500
      body = {error: (error as Error).message}
    }

    outgoing.writeHead(status, {'content-type': 'application/json'}).end(JSON.stringify(body))
  })
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })
  return {close: () => server.close(), url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`}
}
