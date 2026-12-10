import type { ProjectFolder } from '@solus/client-core/project-folders'
import type { TileFolder } from '../../../lib/tile-favicons'

interface TileHost {
  serverId: string
  isReady: boolean
}

export function tileFolderOf(folder: ProjectFolder, hostOf: (hostId: string) => TileHost | null): TileFolder {
  return {
    name: folder.name,
    places: folder.roots.flatMap((root) => {
      const host = hostOf(root.hostId)
      return host?.isReady ? [{ serverId: host.serverId, path: root.path }] : []
    }),
    container: folder.roots.some((root) => root.container === true),
  }
}
