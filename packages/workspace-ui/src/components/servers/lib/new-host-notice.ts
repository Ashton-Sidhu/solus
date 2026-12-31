import { serverConnections } from '@solus/client-core/server-connections'
import { toasts } from '../../../lib/toasts'
import { hostOnboardingStore } from '../host-onboarding.store.svelte'
import { SETUP_PROVIDERS } from './host-onboarding'

/** Settings are copied, but an account is not: name the first one that the source host has. */
async function providerToSignIn(hostId: string, fromHostId: string): Promise<string | null> {
  try {
    const [added, source] = await Promise.all([hostId, fromHostId].map((id) => serverConnections.apiFor(id).setupHostReadiness()))
    return SETUP_PROVIDERS.find(({ id }) => source?.agents?.[id]?.signedIn && !added?.agents?.[id]?.signedIn)?.label ?? null
  } catch {
    return null
  }
}

export async function noticeCopiedSettings(host: { id: string; label: string }, fromHostId: string, fromName: string): Promise<void> {
  const provider = await providerToSignIn(host.id, fromHostId)
  toasts.success(`${host.label} added with settings from ${fromName}`, provider && !hostOnboardingStore.isOpen ? {
    description: `${provider} needs a sign-in there.`,
    action: { label: 'Sign in', onAction: () => hostOnboardingStore.open({ id: serverConnections.resolveId(host.id), label: host.label }) },
  } : undefined)
}
