import { EDITOR_IDS, TERMINAL_APP_IDS, type EditorId, type TerminalAppId } from '@solus/contracts/types'

const iconUrlByPath = import.meta.glob<string>('../app-icons/*.png', {
  eager: true,
  query: '?url',
  import: 'default',
})

const APP_IDS: readonly (EditorId | TerminalAppId)[] = [...EDITOR_IDS, ...TERMINAL_APP_IDS]

function appIdForIconPath(path: string): EditorId | TerminalAppId | undefined {
  const fileName = path.slice(path.lastIndexOf('/') + 1, -'.png'.length)
  return APP_IDS.find((id) => id === fileName)
}

export const APP_ICONS: ReadonlyMap<EditorId | TerminalAppId, string> = new Map(
  Object.entries(iconUrlByPath).flatMap(([path, url]) => {
    const id = appIdForIconPath(path)
    return id ? [[id, url] as const] : []
  }),
)
