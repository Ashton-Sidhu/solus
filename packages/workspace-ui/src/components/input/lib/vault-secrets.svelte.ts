import { SvelteMap } from 'svelte/reactivity'
import type { VaultSecret } from './vault-secret-text'

const NO_SECRETS: readonly VaultSecret[] = []

class VaultSecrets {
  private readonly owners = new SvelteMap<string, VaultSecret[]>()
  private nextId = 1
  dialogOwnerId = $state<string | null>(null)

  secretsFor(ownerId: string): readonly VaultSecret[] {
    return this.owners.get(ownerId) ?? NO_SECRETS
  }

  has(ownerId: string): boolean {
    return this.owners.has(ownerId)
  }

  isNameTaken(ownerId: string, name: string): boolean {
    return this.secretsFor(ownerId).some((secret) => secret.name === name)
  }

  add(ownerId: string, secret: Omit<VaultSecret, 'id'>): void {
    const added = { ...secret, id: this.nextId++ }
    const secrets = this.owners.get(ownerId)
    if (secrets) secrets.push(added)
    else {
      const created = $state([added])
      this.owners.set(ownerId, created)
    }
  }

  remove(ownerId: string, secretId: number): void {
    const secrets = this.owners.get(ownerId)
    const index = secrets?.findIndex((secret) => secret.id === secretId) ?? -1
    if (!secrets || index === -1) return
    secrets.splice(index, 1)
    if (secrets.length === 0) this.owners.delete(ownerId)
  }

  clear(ownerId: string): void {
    this.owners.delete(ownerId)
  }

  openDialog(ownerId: string): void {
    this.dialogOwnerId = ownerId
  }

  closeDialog(): void {
    this.dialogOwnerId = null
  }
}

export const vaultSecrets = new VaultSecrets()
