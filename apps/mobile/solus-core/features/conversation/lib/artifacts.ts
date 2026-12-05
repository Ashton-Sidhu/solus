import { isArtifactRenderTool } from '@solus/contracts/agent-tools'
import { artifactPageAttachmentId, type ArtifactLayout } from '@solus/contracts/artifact-page'
import { UNMEASURED_REPLY_HEIGHT, type WireSessionLoadMessage } from '@solus/contracts/session-history'
import type { WireNormalizedEvent } from '@solus/contracts/types'
import { resolveArtifactTitle } from '@solus/contracts/work-preview'


export interface ArtifactRender {
  title: string
  workId: string
  contentVersion: number
  layout?: ArtifactLayout
}

export function artifactHtmlRender(render: ArtifactRender) {
  return {
    attachmentId: artifactPageAttachmentId(render.workId, render.contentVersion),
    title: render.title,
    height: render.layout?.height ?? UNMEASURED_REPLY_HEIGHT,
    ...(render.layout?.heights && { heights: render.layout.heights }),
  }
}

export function artifactFromHistory(toolName: string, result: WireSessionLoadMessage): ArtifactRender | null {
  if (result.status === 'error' || result.toolStatus === 'error') return null
  if (!isArtifactRenderTool(toolName) && !toolName.endsWith('update_work')) return null
  const ref = result.artifactWorkRef
  if (!ref?.contentVersion) return null
  return { title: ref.title, workId: ref.workId, contentVersion: ref.contentVersion, ...(ref.layout && { layout: ref.layout }) }
}

const NEW_WORK_CONTENT_VERSION = 1

export function artifactFromCreated(event: Extract<WireNormalizedEvent, { type: 'artifact_created' }>): ArtifactRender | null {
  if (event.kind !== 'html' || !event.workId) return null
  return {
    title: resolveArtifactTitle(event.title, event.html ?? ''),
    workId: event.workId,
    contentVersion: event.contentVersion ?? NEW_WORK_CONTENT_VERSION,
    ...(event.layout && { layout: event.layout }),
  }
}
