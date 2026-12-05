import type { PaneId } from '../../../contexts/workspace/routing/location'
import type { RouteParams } from '../../../contexts/workspace/routing/route-registry'

export interface PaneSurfaceProps {
  paneId: PaneId
  surfaceVisible?: boolean
  onAttachFile?: (tabId?: string) => void | Promise<void>
  onScreenshot?: ((tabId?: string) => void | Promise<void>) | null
}

export type RouteSurfaceProps<K extends keyof RouteParams> = PaneSurfaceProps & {
  params: RouteParams[K]
}

export interface InlinePageProps {
  paneId?: PaneId
}
