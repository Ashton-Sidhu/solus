import type { MenuItemConstructorOptions } from 'electron'
import { selectedWebUrl } from '@solus/workspace-ui/components/conversation/lib/external-link'

export function defaultBrowserUrl(linkUrl: string | null, selectionText: string, isEditable: boolean): string | null {
  if (linkUrl) return linkUrl
  return isEditable ? null : selectedWebUrl(selectionText)
}

export function conversationLinkAction(
  linkUrl: string | null,
  selectionText: string,
  sourceTabId: string | null,
  isEditable: boolean,
  onOpen: (url: string, sourceTabId: string) => void,
): MenuItemConstructorOptions | null {
  if (!sourceTabId || isEditable) return null
  const url = linkUrl ?? selectedWebUrl(selectionText)
  if (!url) return null
  return {
    label: 'Open link',
    click: () => onOpen(url, sourceTabId),
  }
}
