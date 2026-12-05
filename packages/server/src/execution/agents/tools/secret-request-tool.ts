import { z } from 'zod'
import { secretPageUrl } from '@solus/contracts/secret-request'
import { requestSecrets, type SecretAsk } from '../../sessions/secret-requests'
import { appSecretTarget } from './app-tools'
import type { AgentTool } from './agent-tool'

/**
 * `request_secret`, a session tool for Claude and Codex (docs/plans/webhooks.md §3.6).
 * It is on every prompted run, whatever this host offers: any tool with a `secretRef`
 * field takes the ref it gives, and a shell command reads the file a `file` secret
 * gives. The mechanism is `sessions/secret-requests.ts`.
 */

const requestSecretFields = {
  secrets: z.array(z.object({
    name: z.string().describe('What it is, for example "GitHub webhook secret".'),
    reason: z.string().describe('Why it is needed and where to find it.'),
    delivery: z.enum(['ref', 'file', 'app']).optional().describe('ref (default): a secretRef for a tool. file: a private file path for your own shell commands, such as a CLI token. app: the person sets a secret that an app declares; give app and appSecret.'),
    url: z.string().refine((url) => secretPageUrl(url) !== null, 'url must be an http or https link.').optional().describe('A sign-in or setup page the card opens. http(s) only.'),
    item: z.string().max(100).optional().describe('The name of the vault item you expect, for example "Stripe", when the credential has an obvious name. The card selects it if it exists.'),
    app: z.string().max(100).optional().describe('delivery "app" only: the app id or slug.'),
    appSecret: z.string().max(64).optional().describe('delivery "app" only: the secret name the app declares, for example STRIPE_KEY.'),
  })).min(1).max(10).describe('Every secret the task needs, on one card.'),
}

const REQUEST_SECRET_DESC = 'Ask the person for secrets (API keys, passwords) on one private card. No value reaches the transcript or you. Each saved one gives a secretRef that a tool\'s `secretRef` field takes in place of the secret: one use, this session, 15 minutes. For a secret that your own shell commands need (a CLI or API token), set `delivery: "file"`: you get the path of a private file that holds it for 24 hours. Read it inside the command, for example `TOKEN="$(cat \'<path>\')" cli ...`; never print it, echo it, or copy it elsewhere. Use it whenever a tool or command needs a credential; never ask the person to type a secret into the conversation. The person can pick an item from their vault: give `item` when the credential has an obvious name. To set a secret that an app declares, use `delivery: "app"` with `app` and `appSecret`. Result: `secrets` in order, each `saved` with its `secretRef` or `path`, `bound` for an app, `declined`, or `failed` with a reason; or `cancelled`. Asked how to provide a secret: call this now, do not explain instead.'

export const requestSecretAgentTool: AgentTool<typeof requestSecretFields> = {
  name: 'request_secret',
  description: REQUEST_SECRET_DESC,
  inputFields: requestSecretFields,
  // The person answers the card; there is nothing more to approve.
  requiresApproval: false,
  async execute(input, context) {
    try {
      const asks: SecretAsk[] = []
      for (const { app, appSecret, ...ask } of input.secrets) {
        if (ask.delivery !== 'app') {
          asks.push(ask)
          continue
        }
        if (!app || !appSecret) throw new Error('delivery "app" needs app and appSecret.')
        asks.push({ ...ask, app: await appSecretTarget(app, appSecret) })
      }
      // The outcome is the answer, not an error: a decline is the person's choice.
      return { ok: true, text: JSON.stringify(await requestSecrets(context, asks)) }
    } catch (err) {
      return { ok: false, text: `request_secret: ${err instanceof Error ? err.message : String(err)}` }
    }
  },
}
