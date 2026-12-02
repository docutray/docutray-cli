import {Args, Flags} from '@oclif/core'

import {BaseCommand} from '../../base-command.js'
import {createClient} from '../../client.js'
import {isInteractive, outputError, outputJson, outputKeyValue, setForceJson} from '../../output.js'
import {outputSplit} from '../split.js'

export default class SplitStatus extends BaseCommand {
  static args = {
    'split-id': Args.string({description: 'Split ID returned by "split" (split_id)', required: true}),
  }

  static description = `Query the status of a split by its split ID. Use this to check on a split started with --no-wait or after a timeout, or to read its segments later. Returns the status and, when it succeeded, the segments with their page ranges, document types and regions.`

  static examples = [
    {command: '<%= config.bin %> split status cm5vm9hx30001m5cgh0p9v8qa', description: 'Check the status of a split'},
    {command: '<%= config.bin %> split status cm5vm9hx30001m5cgh0p9v8qa | jq .segments', description: 'Show only the segments'},
  ]

  static flags = {
    json: Flags.boolean({default: false, description: 'Output as JSON (default when piped)'}),
  }

  async run(): Promise<void> {
    const {args, flags} = await this.parse(SplitStatus)
    setForceJson(flags.json)

    try {
      const client = createClient()
      const result = await client.split.getStatus(args['split-id'])

      if (!isInteractive()) {
        outputJson(result)
        return
      }

      if (result.status === 'SUCCESS') {
        outputSplit(result)
        return
      }

      const icon = result.status === 'FAILED' ? '✗' : '○'
      outputKeyValue(result, [
        {key: 'Split ID', value: result.split_id},
        {icon, key: 'Status', value: result.status},
        {key: 'Candidates', value: result.document_type_code_options.join(', ')},
        ...(result.page_count ? [{key: 'Pages', value: String(result.page_count)}] : []),
        {key: 'Requested', value: result.request_timestamp},
        ...(result.response_timestamp ? [{key: 'Completed', value: result.response_timestamp}] : []),
        ...(result.error ? [{key: 'Error', value: result.error}] : []),
      ])
    } catch (error) {
      outputError(error)
      this.exit(1)
    }
  }
}
