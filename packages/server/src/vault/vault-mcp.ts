import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import type { Integration } from '@solus/contracts/integration-types'
import { profileDirectory, VaultMCP, vaultMcpTools } from '../../vendor/agentic-vault/index'
import { actorFor, ownerKeyOf, type Actor } from '../admission/actor'
import { CREDENTIAL_FREE_PRINCIPAL } from '../admission/principal'
import { isMachineOwner } from '../connection-credentials/connection-credentials'
import { withActorScope } from '../execution/seats/acting-identity'
import { hostUserKey } from '../host/host-user'
import { mayRunCommands } from '../integrations/command-admission'
import { IntegrationGateway, type UpstreamTool } from '../integrations/gateway'
import { stdioServerAddress } from '../integrations/stdio-process'
import { createLogger } from '../logger'
import { resolveHomePath } from '../platform/paths'
import { platformServices } from '../platform/services'

const log = createLogger('integrations', 'vault-mcp.ts')

interface VaultConnection {
  integration: Integration
  gateway: IntegrationGateway
  tools: UpstreamTool[]
}

let service: VaultMCP<VaultConnection> | null = null

function configuration() {
  const app = platformServices().appInfo
  const install = process.env.SOLUS_INSTALL_DIR
  const stage = app && !app.isPackaged && !install ? join(app.appPath, 'build', 'agentic-vault') : null
  const binary = process.env.SOLUS_VAULT_BINARY ?? (install ? join(install, 'libexec', 'native', 'agentic-vault', 'av')
    : app?.isPackaged ? join(dirname(app.appPath), 'agentic-vault', 'av')
    : stage ? join(stage, process.platform + '-' + process.arch, 'av') : '')
  if (!isAbsolute(binary) || !existsSync(binary)) return null
  const profile = process.env.SOLUS_VAULT_PROFILE
  const marker = stage && join(stage, 'project')
  const developmentProject = profile === undefined && marker && existsSync(marker) ? readFileSync(marker, 'utf8').trim() : undefined
  return { binary, directory: profile ?? profileDirectory(!!developmentProject), developmentProject }
}

export async function startVaultMcp(managed?: { binary: string; directory: string; developmentProject?: never } | null) {
  if (service || !isMachineOwner(hostUserKey())) return
  try {
    const options = managed === undefined ? configuration() : managed
    if (!options) return
    const actor = actorFor(CREDENTIAL_FREE_PRINCIPAL)
    const ownerKey = hostUserKey()
    const entries = new Map<string, Integration>()
    const gateway = new IntegrationGateway({ get: id => entries.get(id) ?? null, list: () => [...entries.values()] })
    service = new VaultMCP(options, {
      connect: launch => withActorScope(actor, async () => {
        const url = stdioServerAddress(launch)
        const id = 'agentic-vault-' + url
        const now = new Date().toISOString()
        const integration: Integration = {
          id, url, launch, ownerKey, kind: 'stdio', organizationId: 'local', slug: 'agentic-vault',
          idleStop: options.developmentProject ? 'never' : undefined,
          name: 'Agentic Vault', auth: { kind: 'none' }, createdAt: now, updatedAt: now, disabledTools: [],
        }
        entries.set(id, integration)
        await gateway.startProcess(id, actor.principal)
        const tools = (await gateway.toolsFor(id, ownerKey)).filter(tool => vaultMcpTools.has(tool.name))
        if (!tools.length) throw new Error('No supported vault tools')
        return { integration, tools, gateway }
      }),
      async close() {
        entries.clear()
        await gateway.close()
      },
    })
    const clients = await service.start()
    log.info('vault_mcp_started', { clients, development: !!options.developmentProject })
  } catch {
    log.warn('vault_mcp_start_failed')
  }
}

export async function vaultForRun(actor: Actor, provider: string | undefined, cwd: string | null | undefined, projectId?: string | null) {
  if (!service || !cwd || (provider !== 'codex' && provider !== 'claude-code') ||
      actor.principal.kind !== 'owner' || !isMachineOwner(ownerKeyOf(actor)) || !mayRunCommands(actor.principal)) return null
  try {
    return await service.forContext({ provider, cwd: resolveHomePath(cwd), projectId })
  } catch {
    log.warn('vault_mcp_unavailable', { provider })
    return null
  }
}

export async function stopVaultMcp() {
  const active = service
  service = null
  await active?.close()
}
