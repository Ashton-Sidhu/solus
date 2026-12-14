import { getContext, setContext } from 'svelte'
import type { ArtifactRevision } from './artifact-revisions'

const revisionsKey = Symbol('artifact-revisions')
const messageKey = Symbol('artifact-message')
const groupActionsKey = Symbol('artifact-group-actions')

export function provideArtifactGroupActions(target: () => HTMLElement | undefined): void {
  setContext(groupActionsKey, target)
}

export function getArtifactGroupActions(): (() => HTMLElement | undefined) | undefined {
  return getContext(groupActionsKey)
}

export function provideArtifactRevisions(read: () => Map<string, ArtifactRevision[]>): void {
  setContext(revisionsKey, read)
}

export function getArtifactRevisions(): (() => Map<string, ArtifactRevision[]>) | undefined {
  return getContext(revisionsKey)
}

export function provideArtifactMessage(read: () => string | undefined): void {
  setContext(messageKey, read)
}

export function getArtifactMessage(): (() => string | undefined) | undefined {
  return getContext(messageKey)
}
