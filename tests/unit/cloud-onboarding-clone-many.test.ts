import { expect, test } from 'bun:test'
import { SvelteRunes } from './helpers/svelte-runes'

// The code step of cloud onboarding takes more than one repository
// (docs/plans/one-page-onboarding.md): "Clone and start" makes every chosen
// repository a project and clones it onto the host, and the new chat opens in
// the first one chosen. A failed clone keeps the person on the step; the retry
// clones only what is still missing.
test('clone and start clones every chosen repository and opens the chat in the first one', async () => {
  const runes = new SvelteRunes()
  try {
    const deps = runes.module('clone-many-deps', `
      export const cloudAccount = () => null;
      export const startupAccountRead = () => null;
      export const serverConnections = {};
      export const uplinkAccountSource = () => null;
      export const serversStore = { servers: [], activeCloudServerId: 'cloud' };
      export const added = [];
      export const workspaceProjectsStore = {
        hasLoaded: () => true,
        projectsFor: () => [{ repositoryKey: 'github.com/acme/api', displayName: 'api' }],
        add: async (_serverId, repositoryKey) => { added.push(repositoryKey); },
      };
      export const connectionsStore = {};
      export const computeChoices = () => ({ cloudHost: null, ownMachines: [], sharedMachines: [] });
      export const defaultComputeHost = () => null;
      export const createHostFailureMessage = () => '';
      export const awaitsManagedCompute = () => false;
      export const managedHostNeedsStart = () => false;
      export const hostSetupStore = { readinessByHost: {}, probeUnprobedOnline: async () => {} };
      export const hasSignedInAgentOn = () => null;
      export const cloned = [];
      export const failing = new Set();
      export const ensureRepositoryCheckout = async (serverId, repositoryKey, onStep) => {
        onStep('cloning');
        if (failing.has(repositoryKey)) throw new Error('clone failed');
        cloned.push(repositoryKey);
        return '/work/' + repositoryKey.split('/').at(-1);
      };
    `)
    const path = runes.source('cloud-onboarding', 'packages/workspace-ui/src/components/onboarding/cloud-onboarding.store.svelte.ts', {
      '@solus/client-core/cloud-account': deps,
      '@solus/client-core/server-connections': deps,
      '@solus/client-core/uplink-account': deps,
      '../../contexts': deps,
      './lib/cloud-compute': deps,
      '@solus/client-core/known-host': deps,
      '../servers/host-setup.store.svelte': deps,
      './lib/get-started': deps,
      '../../contexts/workspace/repository-checkout': deps,
      '@solus/contracts/chat': SvelteRunes.file('packages/contracts/src/chat.ts'),
      '@solus/client-core/link-code-state': SvelteRunes.file('packages/client-core/src/link-code-state.ts'),
      'svelte/reactivity': SvelteRunes.file('node_modules/svelte/src/reactivity/index-client.js'),
    })
    const { cloudOnboardingStore: cloud } = await import(path) as typeof import('@solus/workspace-ui/components/onboarding/cloud-onboarding.store.svelte')
    const { added, cloned, failing } = await import(deps) as { added: string[]; cloned: string[]; failing: Set<string> }
    cloud.reopenAt('code')

    // Chosen in this order; choosing a repository again takes it out.
    for (const key of ['github.com/acme/web', 'github.com/acme/api', 'github.com/acme/docs', 'github.com/acme/old']) cloud.toggleRepository(key)
    cloud.toggleRepository('github.com/acme/old')
    expect(cloud.firstChosenRepositoryKey).toBe('github.com/acme/web')

    // Only the repositories that are not a project yet are added.
    expect(await cloud.addChosenRepositories()).toBe(true)
    expect(added).toEqual(['github.com/acme/web', 'github.com/acme/docs'])

    // A clone that fails stops Start, says why, and leaves no checkout to open.
    const checkouts = new Map<string, string>()
    const workspace = { opening: { repositoryRunOn: (repositoryKey: string) => ({ serverId: 'machine', path: checkouts.get(repositoryKey) ?? null }) } }
    failing.add('github.com/acme/api')
    expect(await cloud.prepareChosenRepositories(workspace as never)).toBe(false)
    expect(cloud.repositoryPreparationError).toBe('clone failed')
    expect(cloud.repositoryPreparation).toBeNull()
    expect(cloned).toEqual(['github.com/acme/web'])
    checkouts.set('github.com/acme/web', '/work/web')

    // The retry clones only the missing ones, and the chat opens in the first.
    failing.clear()
    expect(await cloud.prepareChosenRepositories(workspace as never)).toBe(true)
    expect(cloned).toEqual(['github.com/acme/web', 'github.com/acme/api', 'github.com/acme/docs'])
    expect(cloud.preparedCheckout).toEqual({ serverId: 'machine', path: '/work/web' })
    expect(cloud.repositoryPreparationError).toBeNull()
  } finally {
    runes.dispose()
  }
})
