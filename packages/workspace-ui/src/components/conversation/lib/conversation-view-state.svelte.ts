import type { Tab } from '@solus/contracts/types'
import { SvelteMap } from 'svelte/reactivity'
import { ConversationHistoryWindow } from './conversation-history-window.svelte'
import { McpAppViews } from './mcp-app-views.svelte'
import { TranscriptDisclosure } from './transcript-disclosure.svelte'
import { TranscriptVirtualizer, type TranscriptPosition } from './transcript-virtualizer.svelte'

function pictureInPictureVideoTurnKey(ownerDocument: Document): string | null {
  const video = ownerDocument.pictureInPictureElement
  return video?.closest<HTMLElement>('[data-transcript-turn-id]')?.dataset.transcriptTurnId ?? null
}

export class ConversationViewState {
  readonly historyWindow = new ConversationHistoryWindow()
  readonly disclosure = new TranscriptDisclosure()
  readonly turnExpansion = new SvelteMap<string, boolean>()
  readonly mcpApps = new McpAppViews()
  position: TranscriptPosition | null = null
  diffRepositoryPath = $state<string | null>(null)
  gitRepositoryPath = $state<string | null>(null)
  gitRepositoriesExpanded = $state(false)
  claudeAndGptQuotaExpanded = $state(false)
  readonly virtualizer = new TranscriptVirtualizer(
    () => this.position === null,
    (ownerDocument) => [this.mcpApps.pipTurnKey, pictureInPictureVideoTurnKey(ownerDocument)].filter((key) => key !== null),
  )
  private readonly subagents = new Map<string, ConversationViewState>()

  forSubagent(callId: string): ConversationViewState {
    let state = this.subagents.get(callId)
    if (!state) this.subagents.set(callId, (state = new ConversationViewState()))
    return state
  }
}

interface ViewStateOwner {
  tabs: Record<string, Tab>
}

class ConversationViewStates {
  private byTab = new Map<string, ConversationViewState>()

  constructor(private readonly workspace: ViewStateOwner) {}

  forTab(tabId: string): ConversationViewState {
    for (const id of this.byTab.keys()) if (!this.workspace.tabs[id]) this.byTab.delete(id)
    let state = this.byTab.get(tabId)
    if (!state) {
      state = new ConversationViewState()
      this.byTab.set(tabId, state)
    }
    return state
  }
}

const registries = new WeakMap<ViewStateOwner, ConversationViewStates>()

export function conversationViewStates(workspace: ViewStateOwner): ConversationViewStates {
  let registry = registries.get(workspace)
  if (!registry) {
    registry = new ConversationViewStates(workspace)
    registries.set(workspace, registry)
  }
  return registry
}
