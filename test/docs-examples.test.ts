/** Runs the examples of the README and the guides with the real CLI, against a simulated API. */
import {Config} from '@oclif/core'
import {execFile, execFileSync} from 'node:child_process'
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {delimiter, dirname, join, resolve} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {PDFDocument} from 'pdf-lib'
import {afterAll, beforeAll, describe, expect, it} from 'vitest'

import {type Outcome, startApi} from './helpers/api.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FILES = ['README.md', ...readdirSync(join(ROOT, 'docs/guides')).map((name) => `docs/guides/${name}`)]
const TIMEOUT = 120_000
const NO_NETWORK = join(ROOT, 'test/helpers/no-network')

/** Examples that cannot run here. Each pattern must match at least one. */
const NOT_RUN = [/^npm install -g /, /^npx .*<command>/, /^git clone /, /^npm run /, /^docker run /]

interface Example {
  code: string
  language: string
  name: string
}

function examplesOf(file: string): Example[] {
  const text = readFileSync(join(ROOT, file), 'utf8')
  return [...text.matchAll(/^```(\w+)\n(.*?)^```$/gms)].flatMap((match) => {
    const [, language, body] = match as unknown as [string, string, string]
    const name = `${file}:${text.slice(0, match.index).split('\n').length}`
    if (language !== 'yaml') return [{code: body, language, name}]
    // The scripts of a CI workflow
    return [...body.matchAll(/^( *)run: \|\n((?:\1 +.*\n)+)/gm)].map((run) => ({code: run[2]!, language: 'bash', name}))
  })
}

const EXAMPLES = FILES.flatMap((file) => examplesOf(file)).filter((example) => ['bash', 'javascript', 'python'].includes(example.language))
const isRun = (example: Example): boolean => !NOT_RUN.some((pattern) => pattern.test(example.code.trim()))

function example(file: string, text: string): Example {
  const found = EXAMPLES.filter((candidate) => candidate.name.startsWith(file) && candidate.code.includes(text))
  expect(found).toHaveLength(1)
  return found[0]!
}

describe('documentation examples', () => {
  const apis: Partial<Record<Outcome, Awaited<ReturnType<typeof startApi>>>> = {}
  let temp: string
  let bin: string
  let pdf: Uint8Array

  beforeAll(async () => {
    // The examples run the compiled CLI
    execFileSync(process.execPath, [join(ROOT, 'node_modules/typescript/bin/tsc'), '-b'], {cwd: ROOT})
    temp = mkdtempSync(join(tmpdir(), 'docutray-docs-'))
    bin = join(temp, 'bin')
    mkdirSync(bin)
    // login needs a browser or a terminal: its flags are checked below
    writeFileSync(join(bin, 'docutray'), `#!/bin/sh\n[ "$1" = login ] && exit 0\nexec "${process.execPath}" "${ROOT}/bin/run.js" "$@"\n`)
    chmodSync(join(bin, 'docutray'), 0o755)
    writeFileSync(join(bin, 'curl'), '#!/bin/sh\necho "curl $*" >> "$NETWORK_LOG"\nexit 1\n')
    chmodSync(join(bin, 'curl'), 0o755)
    const document = await PDFDocument.create()
    for (let page = 0; page < 3; page++) document.addPage([100, 100])
    pdf = await document.save()
    apis.SUCCESS = await startApi('SUCCESS')
    apis.ERROR = await startApi('ERROR')
  }, TIMEOUT)

  afterAll(() => {
    apis.SUCCESS?.close()
    apis.ERROR?.close()
    rmSync(temp, {force: true, recursive: true})
  })

  /** A folder with the files that the examples read. */
  function workspace(): string {
    const cwd = mkdtempSync(join(temp, 'run-'))
    mkdirSync(join(cwd, 'documents'))
    mkdirSync(join(cwd, 'uploads'))
    for (const name of ['invoice', 'document', 'unknown-document', 'large-document', 'bundle', 'documents/a', 'documents/b', 'uploads/a']) {
      writeFileSync(join(cwd, `${name}.pdf`), pdf)
    }

    writeFileSync(join(cwd, 'photo.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0]))
    for (const name of ['schema', 'new-schema', 'updated-schema']) writeFileSync(join(cwd, `${name}.json`), '{"type":"object"}')
    writeFileSync(join(cwd, 'spec.json'), '{"columns":[{"header":"Total","jsonPath":"$.total"}]}')
    writeFileSync(join(cwd, 'extracted.json'), '{"total":100}')
    writeFileSync(join(cwd, 'rules.dsl'), 'field.total greaterThan 0\n')
    execFileSync('git', ['init', '-q'], {cwd})
    return cwd
  }

  /** The environment is not inherited, and HOME is temporary: no real API key can be read. */
  function run({code, language}: Pick<Example, 'code' | 'language'>, options: {bin?: string; cwd?: string; outcome?: Outcome} = {}) {
    const cwd = options.cwd ?? workspace()
    const source = code.replaceAll('<your-api-key>', 'dt_example_example_example')
    const [command, args] = {
      bash: ['bash', ['-eo', 'pipefail', '-c', source]] as const,
      javascript: [process.execPath, ['--input-type=module', '-e', source]] as const,
      python: ['python3', ['-c', source]] as const,
    }[language]!
    const identity = {EMAIL: 'docs@example.com', GIT_AUTHOR_NAME: 'Docs', GIT_COMMITTER_NAME: 'Docs'}
    const env = {
      ...identity,
      DOCUTRAY_API_KEY: 'dt_example_example_example',
      DOCUTRAY_BASE_URL: apis[options.outcome ?? 'SUCCESS']!.url,
      HOME: cwd,
      NETWORK_LOG: join(cwd, 'network.log'),
      NODE_OPTIONS: `--import ${pathToFileURL(join(NO_NETWORK, 'node.mjs')).href}`,
      PYTHONDONTWRITEBYTECODE: '1',
      PYTHONPATH: NO_NETWORK,
      PATH: [options.bin ?? bin, dirname(process.execPath), process.env.PATH].join(delimiter),
    }
    return new Promise<{blocked: string; code: number; stderr: string; stdout: string}>((done) => {
      const child = execFile(command, [...args], {cwd, env, killSignal: 'SIGKILL', timeout: TIMEOUT / 2}, (error, stdout, stderr) => {
        const blocked = existsSync(env.NETWORK_LOG) ? readFileSync(env.NETWORK_LOG, 'utf8') : ''
        done({blocked, code: error ? Number(error.code) : 0, stderr, stdout})
      })
      child.stdin?.end()
    })
  }

  it('finds the examples, and every exclusion is needed', () => {
    expect(EXAMPLES.length).toBeGreaterThan(50)
    for (const pattern of NOT_RUN) {
      expect(EXAMPLES.some(({code}) => pattern.test(code.trim())), String(pattern)).toBe(true)
    }
  })

  it.concurrent.each(EXAMPLES.filter((candidate) => isRun(candidate)))('$name runs', async (candidate) => {
    const {blocked, code, stderr, stdout} = await run(candidate)
    expect(blocked, 'connections outside this machine').toBe('')
    expect(code, stderr).toBe(0)
    // What jq and JavaScript print for a field that does not exist
    expect(stdout.split('\n').filter((line) => /^(null|undefined)$/.test(line))).toEqual([])
    expect(stderr).not.toContain('"error"')
  }, TIMEOUT)

  it.each([
    ['javascript', 'await fetch("https://api.example.com").catch(() => {})', 'api.example.com\n'],
    ['python', 'import socket\ntry:\n  socket.create_connection(("api.example.com", 443))\nexcept OSError:\n  pass', 'api.example.com\n'],
    ['bash', 'DOCUTRAY_BASE_URL=https://api.example.com docutray types list || true', 'api.example.com\n'],
    ['bash', 'curl https://api.example.com || true', 'curl https://api.example.com\n'],
  ])('detects a connection outside this machine from %s: %s', async (language, code, expected) => {
    const {blocked} = await run({code, language})
    expect([...new Set(blocked.split('\n'))].join('\n')).toBe(expected)
  }, TIMEOUT)

  it('every flag exists', async () => {
    const config = await Config.load({root: ROOT})
    const unknown: string[] = []
    let checked = 0
    for (const file of FILES) {
      const text = readFileSync(join(ROOT, file), 'utf8').replaceAll('\\\n', ' ')
      for (const [, call] of text.matchAll(/\bdocutray ((?:[^`|#<>()\n]|<[\w-]+>)+)/g)) {
        const words = call!.trim().split(/\s+/)
        const id = [3, 2, 1].map((length) => words.slice(0, length).join(':')).find((candidate) => config.findCommand(candidate))
        if (!id) continue
        const {flags} = config.findCommand(id)!
        for (const [, name] of call!.replaceAll(/'[^']*'|"[^"]*"/g, '').matchAll(/\s--([\w-]+)/g)) {
          checked++
          const negated = name!.replace(/^no-/, '')
          const known = flags[name!] ?? (flags[negated]?.type === 'boolean' && flags[negated].allowNo)
          if (!known && name !== 'help') unknown.push(`${file}: docutray ${id.replaceAll(':', ' ')} --${name}`)
        }
      }
    }

    expect(checked).toBeGreaterThan(50)
    expect(unknown).toEqual([])
  })

  describe('when the processing fails', () => {
    const job = (command: string) => ({code: command, language: 'bash'})

    it.concurrent.each([
      ['convert invoice.pdf -t invoice --async', 'Conversion conv_abc123 failed: Unreadable document'],
      ['identify invoice.pdf --async', 'Identification iden_1 failed: Unreadable document'],
      ['steps run extract-fields invoice.pdf', 'Execution exec_abc123 failed: Unreadable document'],
    ])('%s exits with 1 and keeps the result', async (command, message) => {
      const {code, stderr, stdout} = await run(job(`docutray ${command} 2> error.json || code=$?; jq -rs last.error error.json >&2; exit $code`), {outcome: 'ERROR'})
      expect(code).toBe(1)
      expect(JSON.parse(stdout).status).toBe('ERROR')
      expect(stderr.trim()).toBe(message)
    }, TIMEOUT)

    it('the polling loop stops', async () => {
      const {code, stderr} = await run(example('docs/guides/ai-agent-usage.md', 'steps status "$exec_id"'), {outcome: 'ERROR'})
      expect(code).toBe(1)
      expect(stderr).toBe('Execution: exec_abc123\nUnreadable document\n')
    }, TIMEOUT)

    it('the batch lists the failed files and keeps their conversion IDs', async () => {
      const cwd = workspace()
      const {stderr} = await run(example('docs/guides/ai-agent-usage.md', 'errors+='), {cwd, outcome: 'ERROR'})
      expect(stderr).toBe('Failed files: documents/a.pdf documents/b.pdf\n')
      for (const name of ['a', 'b']) expect(readFileSync(join(cwd, `results/${name}.log`), 'utf8')).toContain('conv_abc123')
    }, TIMEOUT)

    it.each([
      ['docs/guides/document-processing.md', 'documents', 0],
      ['docs/guides/ai-agent-usage.md', 'uploads', 1],
    ])('the batch of %s that reads %s goes on after a failed file', async (file, folder, expected) => {
      const cwd = workspace()
      writeFileSync(join(cwd, folder, 'b.pdf'), pdf)
      const {code, stderr} = await run(example(file, `in ${folder}/*.pdf`), {cwd, outcome: 'ERROR'})
      expect(code).toBe(expected)
      expect(stderr.match(/^Failed: .*$/gm)).toEqual([`Failed: ${folder}/a.pdf`, `Failed: ${folder}/b.pdf`])
      expect(stderr).toContain('conv_abc123')
    }, TIMEOUT)

    it('an unknown flag exits with 2 and plain text', async () => {
      const {code, stderr, stdout} = await run(job('docutray types list --table'))
      expect(code).toBe(2)
      expect(stdout).toBe('')
      expect(stderr).toContain('Nonexistent flag: --table')
      expect(() => JSON.parse(stderr)).toThrow()
    }, TIMEOUT)
  })

  it.each(['type-backups', 'types'])('the script that fills %s exports every page', async (folder) => {
    // A stand-in for the CLI, with 250 types: running the real one for each type is slow
    const stub = mkdtempSync(join(temp, 'stub-'))
    writeFileSync(join(stub, 'docutray'), `#!/bin/bash
[ "$1 $2" = "types export" ] && { echo {} > "$5"; exit; }
[ "$1 $2 $3 $4 $5" = "types list --limit 100 --page" ] || exit 1
jq -n --argjson page "$6" '{data: [range(($page - 1) * 100; [$page * 100, 250] | min) | {codeType: "type_\\(.)"}], pagination: {total: 250}}'
`)
    chmodSync(join(stub, 'docutray'), 0o755)
    const cwd = workspace()
    const {code, stderr} = await run(example('docs/guides/document-types.md', `mkdir -p ${folder}\n`), {bin: stub, cwd})
    expect(code, stderr).toBe(0)
    expect(readdirSync(join(cwd, folder))).toHaveLength(250)
  }, TIMEOUT)
})
