import { describe, expect, test } from 'bun:test'
import { conversationLinkAction, defaultBrowserUrl } from '@solus/desktop-main/conversation-link-action'

describe('native conversation link action', () => {
  test('opens the selected address from the original conversation', () => {
    let sourceTabId = 'remote-tab'
    const opened: { url: string; sourceTabId: string }[] = []
    const action = conversationLinkAction(
      null, 'http://localhost:5173/', sourceTabId, false,
      (url, tabId) => opened.push({ url, sourceTabId: tabId }),
    )
    expect(action?.label).toBe('Open link')
    // Switching tabs while the native menu is open must not change the host.
    sourceTabId = 'local-tab'
    Reflect.apply(action!.click!, undefined, [])
    expect(opened).toEqual([{ url: 'http://localhost:5173/', sourceTabId: 'remote-tab' }])
  })

  test('opens the link under the pointer, not the selected text', () => {
    const opened: string[] = []
    const action = conversationLinkAction(
      'https://developers.cloudflare.com/containers/', 'Container API', 'tab', false,
      (url) => opened.push(url),
    )
    Reflect.apply(action!.click!, undefined, [])
    expect(opened).toEqual(['https://developers.cloudflare.com/containers/'])
  })

  test('offers the default browser for a link or a selected address, and nothing else', () => {
    // WHY: a selected address offered only the Solus browser pane, while a
    // link offered both. The default browser must follow the same evidence.
    expect(defaultBrowserUrl('https://example.com/a', 'Example', false)).toBe('https://example.com/a')
    expect(defaultBrowserUrl(null, ' https://logging.us.internal.ai ', false)).toBe('https://logging.us.internal.ai')
    expect(defaultBrowserUrl(null, 'See https://example.com', false)).toBeNull()
    expect(defaultBrowserUrl(null, '', false)).toBeNull()
    expect(defaultBrowserUrl(null, 'https://example.com', true)).toBeNull()
  })

  test('does not add a conversation action to input fields or other selections', () => {
    const onOpen = () => { throw new Error('No action should open') }
    expect(conversationLinkAction(null, 'https://example.com', null, false, onOpen)).toBeNull()
    expect(conversationLinkAction('https://example.com', '', null, false, onOpen)).toBeNull()
    expect(conversationLinkAction(null, 'https://example.com', 'tab', true, onOpen)).toBeNull()
    expect(conversationLinkAction(null, 'See https://example.com', 'tab', false, onOpen)).toBeNull()
  })
})
