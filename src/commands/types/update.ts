import {Args, Flags} from '@oclif/core'
import type {ConversionMode, DocumentTypeUpdateParams} from 'docutray'

import {BaseCommand} from '../../base-command.js'
import {createClient} from '../../client.js'
import {isInteractive, outputError, outputKeyValue, outputSuccess, setForceJson} from '../../output.js'
import {parseConversionSpec, parseSchema} from '../../parse-schema.js'
import {resolveDocumentTypeId} from '../../resolve-type.js'

export default class TypesUpdate extends BaseCommand {
  static args = {
    code: Args.string({description: 'Document type code to update', required: true}),
  }

  static description = `Update an existing document type. Allows modifying name, description, schema, prompt hints, and other settings. At least one field to update must be provided. The code identifier cannot be changed.`

  static examples = [
    {command: '<%= config.bin %> types update invoice --name "Updated Invoice"', description: 'Update the name'},
    {command: '<%= config.bin %> types update invoice --schema new-schema.json', description: 'Update the schema from a file'},
    {command: '<%= config.bin %> types update invoice --prompt-hints "Use dd/mm/yyyy for dates"', description: 'Update prompt hints'},
    {command: '<%= config.bin %> types update invoice --publish', description: 'Publish a draft type'},
    {command: '<%= config.bin %> types update invoice --conversion-spec spec.json', description: 'Replace the export spec (JSON → CSV/Excel column mapping)'},
    {command: '<%= config.bin %> types update invoice --no-conversion-spec', description: 'Remove the export spec from the type'},
  ]

  static flags = {
    'conversion-mode': Flags.string({description: 'Conversion mode', options: ['json', 'toon', 'multi_prompt']}),
    'conversion-spec': Flags.string({description: 'Export spec (JSON → CSV/Excel column mapping): file path or inline JSON. Accepts a bare spec ({"columns":[...]} or {"sheets":[...]}) or a full "types export" payload.', exclusive: ['no-conversion-spec']}),
    description: Flags.string({description: 'New description'}),
    draft: Flags.boolean({allowNo: true, description: 'Set draft status'}),
    'identify-hints': Flags.string({description: 'Hints for automatic document identification'}),
    json: Flags.boolean({default: false, description: 'Output as JSON (default when piped)'}),
    'keep-ordering': Flags.boolean({allowNo: true, description: 'Preserve property ordering in extraction output'}),
    name: Flags.string({description: 'New name'}),
    'no-conversion-spec': Flags.boolean({default: false, description: 'Remove the export spec from the document type', exclusive: ['conversion-spec']}),
    'prompt-hints': Flags.string({description: 'General extraction prompt hints'}),
    publish: Flags.boolean({default: false, description: 'Publish immediately (sets draft to false)', exclusive: ['draft']}),
    schema: Flags.string({description: 'New JSON schema: file path or inline JSON string. Unlike "types create", a conversionSpec embedded in a "types export" payload is ignored — use --conversion-spec to change it.'}),
  }

  async run(): Promise<void> {
    const {args, flags} = await this.parse(TypesUpdate)
    setForceJson(flags.json)

    try {
      const params: DocumentTypeUpdateParams = {}

      if (flags.name !== undefined) params.name = flags.name
      if (flags.description !== undefined) params.description = flags.description
      if (flags.schema !== undefined) params.jsonSchema = parseSchema(flags.schema)
      if (flags['prompt-hints'] !== undefined) params.promptHints = flags['prompt-hints']
      if (flags['identify-hints'] !== undefined) params.identifyPromptHints = flags['identify-hints']
      if (flags['conversion-mode'] !== undefined) params.conversionMode = flags['conversion-mode'] as ConversionMode
      if (flags['keep-ordering'] !== undefined) params.keepPropertyOrdering = flags['keep-ordering']
      if (flags['conversion-spec'] !== undefined) params.conversionSpec = parseConversionSpec(flags['conversion-spec'])
      else if (flags['no-conversion-spec']) params.conversionSpec = null
      if (flags.publish) params.isDraft = false
      else if (flags.draft !== undefined) params.isDraft = flags.draft

      if (Object.keys(params).length === 0) {
        throw new Error('At least one field to update must be provided')
      }

      const client = createClient()
      const id = await resolveDocumentTypeId(client, args.code)
      const result = await client.documentTypes.update(id, params)

      outputKeyValue(result, [
        {key: 'Code', value: result.codeType},
        {key: 'Name', value: result.name},
        {key: 'Description', value: result.description || '(none)'},
        {key: 'Draft', value: result.isDraft ? 'yes' : 'no'},
      ])

      // Piped, the document type above is the only output: a second JSON would break its parsing.
      if (isInteractive()) outputSuccess(result, `Updated document type "${result.codeType}"`)
    } catch (error) {
      outputError(error)
      this.exit(1)
    }
  }
}
