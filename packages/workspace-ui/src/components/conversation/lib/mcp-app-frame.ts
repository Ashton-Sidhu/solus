import { localApi } from '@solus/client-core/local-api'
import { mcpAppAvailableDisplayModes, mcpAppContainerDimensions, mcpAppHostContext, type McpAppDisplayMode, type McpAppHostContext } from '@solus/client-core/mcp-app-context'
import { createMcpAppHost, type McpAppHostOptions } from '@solus/client-core/mcp-app-host'
import { MCP_APP_PERMISSIONS, type McpAppPermission } from '@solus/contracts/mcp-apps'
import { ownerWindowOf } from '../../../lib/owner-window'

export interface McpAppFrameView {
  onNavigated(): void
  displayMode(): McpAppDisplayMode
  onConversationWidth(width: number): void
}

export function connectMcpAppFrame(
  frame: HTMLIFrameElement,
  options: Omit<McpAppHostOptions, 'post'>,
  view: McpAppFrameView,
) {
  const host = createMcpAppHost({ ...options, post: (json) => frame.contentWindow?.postMessage(JSON.parse(json), '*') })
  const receive = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow) return
    let json: string | undefined
    try {
      json = JSON.stringify(event.data)
    } catch {
      return
    }
    if (json) void host.receive(json)
  }
  let loads = 0
  const loaded = () => {
    loads++
    if (loads > 1) {
      host.dispose()
      view.onNavigated()
    }
  }
  frame.addEventListener('load', loaded)
  const ownerWindow = ownerWindowOf(frame)
  ownerWindow.addEventListener('message', receive)
  let sentDimensions = ''
  const resizes = new ResizeObserver(() => {
    if (!frame.clientWidth) return
    const dimensions = JSON.stringify(mcpAppFrameDimensions(frame, view.displayMode()))
    if (dimensions === sentDimensions) return
    sentDimensions = dimensions
    host.updateContext()
  })
  resizes.observe(frame)
  const conversation = frame.closest(CONVERSATION_SELECTOR)
  const conversationResizes = new ResizeObserver(() => {
    if (conversation?.clientWidth) view.onConversationWidth(conversation.clientWidth)
  })
  if (conversation) conversationResizes.observe(conversation)
  return {
    host,
    disconnect: () => {
      resizes.disconnect()
      conversationResizes.disconnect()
      frame.removeEventListener('load', loaded)
      ownerWindow.removeEventListener('message', receive)
      host.dispose()
    },
  }
}

const CONVERSATION_SELECTOR = '[data-slot="conversation"]'

function mcpAppFrameDimensions(frame: Pick<HTMLIFrameElement, 'clientWidth' | 'clientHeight'>, displayMode: McpAppDisplayMode) {
  return mcpAppContainerDimensions({ width: frame.clientWidth, height: frame.clientHeight }, displayMode)
}

export function mcpAppTurnKey(element: Element): string | undefined {
  return element.closest<HTMLElement>('[data-transcript-turn-id]')?.dataset.transcriptTurnId
}

function mcpAppPlatform(): 'web' | 'desktop' {
  return localApi.getPlatform?.() === 'web' ? 'web' : 'desktop'
}

export function mcpAppSupportedPermissions(): McpAppPermission[] {
  if (!globalThis.isSecureContext) return []
  return mcpAppPlatform() === 'desktop' ? ['microphone', 'clipboardWrite'] : [...MCP_APP_PERMISSIONS]
}

export function mcpAppContext(
  frame: Pick<HTMLIFrameElement, 'clientWidth' | 'clientHeight'>,
  isDark: boolean,
  displayMode: McpAppDisplayMode,
  conversationWidth: number,
): McpAppHostContext {
  const style = getComputedStyle(document.documentElement)
  const read = (name: string) => style.getPropertyValue(name).trim()
  return mcpAppHostContext({
    theme: isDark ? 'dark' : 'light',
    displayMode,
    availableDisplayModes: mcpAppAvailableDisplayModes({ conversationWidth }),
    size: { width: frame.clientWidth, height: frame.clientHeight },
    platform: mcpAppPlatform(),
    touch: globalThis.matchMedia?.('(pointer: coarse)').matches ?? false,
    hover: globalThis.matchMedia?.('(hover: hover)').matches ?? true,
    palette: {
      background: read('--solus-container-bg'),
      raised: read('--solus-render-raised'),
      strong: read('--solus-surface-hover'),
      text: read('--solus-text-primary'),
      textSecondary: read('--solus-text-secondary'),
      textTertiary: read('--solus-text-tertiary'),
      border: read('--solus-render-border'),
      accent: read('--solus-accent'),
      info: read('--solus-status-unread'),
      danger: read('--solus-status-error'),
      success: read('--solus-status-complete'),
      warning: read('--warning'),
      fontSans: read('--solus-font-family'),
      fontMono: read('--solus-code-font-family'),
    },
  })
}
