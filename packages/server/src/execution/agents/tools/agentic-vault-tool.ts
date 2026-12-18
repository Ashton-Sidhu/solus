import { z } from 'zod'
import { currentPersonKey } from '../../../connection-credentials/acting-scope'
import { isMachineOwner } from '../../../connection-credentials/connection-credentials'
import { agenticVaultEnabled, callAgenticVault, vaultRoute } from '../../../vault/agentic-vault'
import { projectIdOfSession } from './project-catalog'
import type { AgentTool } from './agent-tool'

const fields = {
  action: z.enum(['list', 'request', 'http']),
  route: vaultRoute.optional(),
}

export const agenticVaultTool: AgentTool<typeof fields> = {
  name: 'vault_agent',
  description: 'List the approved route names for this project or folder and provider, request owner approval, or perform a configured HTTPS GET. Use a listed route or a unique relative secret path such as staging/aws. Never give a URL or a credential. A pending result needs the owner to decide in Agentic Vault.',
  inputFields: fields,
  strictInput: true,
  requiresApproval: false,
  isOffered: agenticVaultEnabled,
  async execute(input, context) {
    const sessionId = context.sessionId()
    if (!sessionId || !isMachineOwner(currentPersonKey())) return { ok: false, text: 'A session of the machine owner is required.' }
    if ((input.action === 'list') !== (input.route === undefined)) return { ok: false, text: 'Give a route only for request and http.' }
    try {
      const projectId = await projectIdOfSession(sessionId)
      const result = await callAgenticVault(input, context.cwd, context.provider, context.abortSignal, projectId)
      return { ok: ['ok', 'approved', 'pending'].includes(result.status), text: JSON.stringify(result), format: 'json' }
    } catch {
      return { ok: false, text: context.abortSignal.aborted ? 'Vault operation cancelled.' : 'Check the vault service and the client for this project or folder and provider.' }
    }
  },
}
