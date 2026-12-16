import { SvelteMap } from 'svelte/reactivity'
import type { IntegrationSkill } from '@solus/contracts/integrations/skills'
import type { IntegrationResourceLists } from '@solus/contracts/integration-types'
import type { IntegrationPromptGetRequest, IntegrationPromptList, IntegrationPromptText } from '@solus/contracts/integrations/prompts'
import { HostProjectLists, type HostListsSource } from '@solus/client-core/host-project-lists'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { serverConnections } from '@solus/client-core/server-connections'

const source: HostListsSource = {
  connection: (serverId) => ({ api: serverConnections.apiFor(serverId), events: serverConnections.eventsFor(serverId) }),
  watchReconnects: (serverId, reconnected) => serverConnections.onReadinessChange((hostId, readiness) => {
    if (hostId === serverId && readiness === 'ready') reconnected()
  }),
  onForgotten: (forgotten) => hostCatalog.onForgotten((host) => forgotten(host.id)),
}

export class IntegrationSkillsStore extends HostProjectLists<IntegrationSkill[]> {
  constructor() {
    super({
      read: (api, place) => api.integrationSkillList(place),
      empty: [],
      refreshOnOpen: true,
      rereadOn: ['integration.changed', 'integration.connectionChanged'],
      source,
      map: () => new SvelteMap(),
    })
  }
}

export class IntegrationPromptsStore extends HostProjectLists<IntegrationPromptList> {
  constructor() {
    super({
      read: (api, place) => api.integrationPromptList(place ?? {}),
      empty: { prompts: [], signIn: [] },
      rereadOn: ['integration.changed', 'integration.connectionChanged'],
      source,
      map: () => new SvelteMap(),
    })
  }

  expand(serverId: string, request: IntegrationPromptGetRequest): Promise<IntegrationPromptText> {
    return serverConnections.apiFor(serverId).integrationPromptGet(request)
  }
}

export class IntegrationResourceListsStore extends HostProjectLists<IntegrationResourceLists> {
  constructor() {
    super({
      read: (api, place) => api.integrationResourceList(place ?? {}),
      empty: { resources: [], templates: [] },
      rereadOn: ['integration.changed'],
      source,
      map: () => new SvelteMap(),
    })
  }
}
