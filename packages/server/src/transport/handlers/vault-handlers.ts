import { z } from 'zod'
import {
  vaultImportRequestSchema,
  vaultItemRevealRequestSchema,
  vaultItemSaveRequestSchema,
  vaultOnePasswordConnectRequestSchema,
  type VaultState,
} from '@solus/contracts/vault-items'
import { vaultSecretRequestSchema } from '@solus/contracts/pasted-secrets'
import { isHostOwner } from '../../admission/principal'
import { saveVaultSecret } from '../../execution/sessions/secret-requests'
import { isApiMode } from '../../host/api-mode'
import { machineKind } from '../../host/machine-kind'
import { secretProtection } from '../../platform/secrets'
import type { OnePasswordConnection } from '../../vault/one-password'
import type { Vault } from '../../vault/vault'
import type { HandlerCtx, SolusServer } from '../server'

/**
 * The vault's methods. The vault is the
 * machine owner's alone (decision 1): every method refuses anyone else, and a
 * cloud machine or the Solus API has no vault.
 */
export function ownsVault(ctx: Pick<HandlerCtx, 'principal'>): boolean {
  return isHostOwner(ctx.principal) && !isApiMode() && machineKind() !== 'cloud'
}

export function assertMachineOwner(ctx: Pick<HandlerCtx, 'principal'>): void {
  if (!ownsVault(ctx)) throw new Error('Only the owner of this machine can use its vault.')
}

function isAtThisMachine(ctx: Pick<HandlerCtx, 'principal'>): boolean {
  return ctx.principal.kind === 'owner' && ctx.principal.via === 'local'
}

export function registerVaultHandlers(server: SolusServer, deps: { vault: Vault; onePassword: OnePasswordConnection }): void {
  const { vault, onePassword } = deps
  const state = async (ctx: Pick<HandlerCtx, 'principal'>): Promise<VaultState> => ({
    items: await vault.list(),
    protection: secretProtection(),
    onePassword: onePassword.state(),
    onePasswordApp: isAtThisMachine(ctx) ? await onePassword.app() : null,
  })

  server.register('vaultList', (_args, ctx) => {
    assertMachineOwner(ctx)
    return state(ctx)
  })
  server.register('vaultItemSave', ([input], ctx) => {
    assertMachineOwner(ctx)
    return vault.save(vaultItemSaveRequestSchema.parse(input))
  })
  server.register('vaultItemDelete', async ([id], ctx) => {
    assertMachineOwner(ctx)
    await vault.delete(z.string().min(1).max(64).parse(id))
  })
  server.register('vaultItemReveal', ([input], ctx) => {
    assertMachineOwner(ctx)
    const request = vaultItemRevealRequestSchema.parse(input)
    return vault.value(request.id, request.field)
  })
  server.register('vaultOnePasswordConnect', async ([input], ctx) => {
    assertMachineOwner(ctx)
    const request = vaultOnePasswordConnectRequestSchema.parse(input)
    // The approval shows on this machine's screen: a person on another device cannot answer it (§5.1).
    if (request.mode === 'desktop' && !isAtThisMachine(ctx)) {
      throw new Error('Desktop sign-in works only at this machine. Use a service account token from another device.')
    }
    await onePassword.connect(request)
    vault.changed([])
    return state(ctx)
  })
  server.register('vaultOnePasswordDisconnect', (_args, ctx) => {
    assertMachineOwner(ctx)
    onePassword.disconnect()
    vault.changed([])
    return state(ctx)
  })
  server.register('vaultOnePasswordItems', async (_args, ctx) => {
    assertMachineOwner(ctx)
    const linked = new Map((await vault.list()).flatMap((item) => (item.reference ? [[item.reference, item.id] as const] : [])))
    return onePassword.items(linked)
  })
  server.register('vaultImport', ([input], ctx) => {
    assertMachineOwner(ctx)
    return vault.import(vaultImportRequestSchema.parse(input))
  })
  server.register('secretStoreFromVault', async ([ipcCtx, input], ctx) => {
    assertMachineOwner(ctx)
    const request = vaultSecretRequestSchema.parse(input)
    const value = 'itemId' in request ? await vault.value(request.itemId, request.field) : await onePassword.resolveReference(request.reference)
    return { file: saveVaultSecret(value, ipcCtx.session.sessionId || null, 'itemId' in request ? 'item' : 'reference') }
  })
}
