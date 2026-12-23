import {Args, Flags} from '@oclif/core'
import type {IdentifyParams} from 'docutray'
import {readFileSync} from 'node:fs'
import {basename} from 'node:path'

import {BaseCommand} from '../base-command.js'
import {createClient} from '../client.js'
import {isStderrInteractive, outputError, outputJobError, outputJson, outputList, setForceJson} from '../output.js'
import {listOrganizationDocumentTypeCodes} from '../resolve-type.js'
import {validateSource} from '../validators.js'

export default class Identify extends BaseCommand {
  static args = {
    source: Args.string({description: 'File path or URL to identify', required: true}),
  }

  static description = `Identify the type of a document by analyzing its content. Returns the best-matching document type along with alternative matches ranked by confidence score. By default all published document types of your organization are considered (drafts and public platform types are not); use --types to restrict identification to a specific set of document types or to include public types. With a platform (admin) API key, always pass --types. Accepts a local file path or a public URL.`

  static examples = [
    {command: '<%= config.bin %> identify document.pdf', description: 'Identify a local document'},
    {command: '<%= config.bin %> identify https://example.com/doc.pdf', description: 'Identify a document from a URL'},
    {command: '<%= config.bin %> identify document.pdf --types invoice,receipt,contract', description: 'Restrict to specific document types'},
    {command: '<%= config.bin %> identify document.pdf --json', description: 'Force JSON output'},
    {command: '<%= config.bin %> identify document.pdf --async', description: 'Use async processing with status polling'},
  ]

  static flags = {
    async: Flags.boolean({default: false, description: 'Use async processing with polling (default: false). Status updates are emitted to stderr.'}),
    json: Flags.boolean({default: false, description: 'Output as JSON (default when piped)'}),
    types: Flags.string({description: 'Comma-separated list of document type codes to restrict identification (e.g. invoice,receipt). Default: all published document types of your organization. Public types are only considered when listed here'}),
  }

  async run(): Promise<void> {
    const {args, flags} = await this.parse(Identify)
    setForceJson(flags.json)

    try {
      const client = createClient()
      const {isUrl} = validateSource(args.source)

      const documentTypeCodeOptions = flags.types
        ? flags.types.split(',').map((t) => t.trim())
        : await listOrganizationDocumentTypeCodes(client)
      if (documentTypeCodeOptions.length === 0) {
        throw new Error('No published document types found in your organization. Publish one with "docutray types update <code> --publish", or pass --types.')
      }

      const params: IdentifyParams = {
        documentTypeCodeOptions,
        ...(isUrl
          ? {url: args.source}
          : {file: readFileSync(args.source), filename: basename(args.source)}),
      }

      const result = flags.async
        ? await (async () => {
            const status = await client.identify.runAsync(params)
            return status.wait({
              onStatus(s) {
                if (isStderrInteractive()) {
                  process.stderr.write(`  Status: ${s.status}\n`)
                } else {
                  process.stderr.write(JSON.stringify({status: s.status}) + '\n')
                }
              },
            })
          })()
        : await client.identify.run(params)

      if (result.document_type) {
        const rows = [
          {code: result.document_type.code, confidence: result.document_type.confidence, name: result.document_type.name},
          ...(result.alternatives || []).map((alt: {code: string; confidence: number; name: string}) => ({
            code: alt.code,
            confidence: alt.confidence,
            name: alt.name,
          })),
        ]
        outputList(result, rows, ['code', 'name', 'confidence'])
      } else {
        outputJson(result)
      }

      if ('status' in result && result.status === 'ERROR') {
        outputJobError(`Identification ${result.id}`, result.error)
      }
    } catch (error) {
      outputError(error)
      this.exit(1)
    }
  }
}
