import type { Attribution } from '@solus/contracts/user'
import type { IssueDetails } from '@solus/contracts/task-types'
import { renderArtifactPreview } from '../works/artifact-preview'
import { loadWork } from '../works/works'
import { createLogger } from '../../logger'
import { writeAssetUpload } from '../assets/assets'
import type { RecordScope } from '../../admission/principal'
import { taskAdapters } from './providers/registry'
import { cachedTask, commentOnTask } from './task'
import { taskHomeOf } from './task-store'
import type { TaskHome } from './providers/types'

const log = createLogger('main', 'task-artifacts.ts')


export interface ArtifactCommentParts {
  title: string
  previewUri: string
  sourceUri: string
  sourceFileName: string
  includeSource: boolean
}

export function artifactCommentBody(parts: ArtifactCommentParts): string {
  const lines = [`![${parts.title}](${parts.previewUri})`, '']
  if (parts.includeSource) {
    lines.push(`Interactive artifact “${parts.title}” — source: [${parts.sourceFileName}](${parts.sourceUri})`)
  } else {
    lines.push(`Interactive artifact “${parts.title}” — the interactive copy is open in Solus.`)
  }
  return lines.join('\n')
}

export function artifactFileBase(title: string): string {
  return title.replace(/[^\w.\- ]+/g, '_').trim().slice(0, 80) || 'artifact'
}

export async function attachArtifactToTask(
  scope: RecordScope,
  taskId: string,
  workId: string,
  by: Attribution,
): Promise<IssueDetails> {
  await cachedTask(taskId)
  const home = await taskHomeOf(taskId)
  const work = await loadWork(scope, workId)
  if (!work) throw new Error('This artifact no longer exists.')
  if (work.type !== 'artifact') throw new Error(`"${work.title}" is a ${work.type}, not an artifact.`)
  if (!work.content.trim()) throw new Error(`"${work.title}" is empty; there is nothing to render.`)

  const fileBase = artifactFileBase(work.title)
  const preview = await renderArtifactPreview(work.content)
  const still = await writeAssetUpload({ name: `${fileBase}.png`, mime: 'image/png', dataUrl: preview })
  const source = await writeAssetUpload({
    name: `${fileBase}.html`,
    mime: 'text/html',
    dataUrl: `data:text/html;base64,${Buffer.from(work.content, 'utf8').toString('base64')}`,
  })

  const sourceFileName = `${fileBase}.html`
  const includeSource = home !== null && sourceTravelsTo(home, source.uri, sourceFileName)

  const body = artifactCommentBody({
    title: work.title,
    previewUri: still.uri,
    sourceUri: source.uri,
    sourceFileName,
    includeSource,
  })
  log.info('task_artifact_attached', { taskId, workId, provider: home?.provider ?? null, includeSource })
  return commentOnTask(scope, taskId, { body, by })
}

export function sourceTravelsTo(home: TaskHome, sourceUri: string, sourceFileName: string): boolean {
  return taskAdapters().provider(home.provider).unpublishableAssets(home, `[${sourceFileName}](${sourceUri})`).length === 0
}
