import type { SharedProject } from '@solus/contracts/shared-projects'

const copies = new Map<string, SharedProject | null>()
const listeners = new Set<() => void>()

export function sharedProjectCopy(projectId: string): SharedProject | null {
  return copies.get(projectId) ?? null
}

export function isSharedProjectUnread(projectId: string): boolean {
  return !copies.has(projectId)
}

export function keepSharedProjectCopies(projects: readonly SharedProject[]): void {
  let isChanged = false
  for (const project of projects) {
    const held = copies.get(project.id)
    if (!held || held.revision !== project.revision || held.updatedAt !== project.updatedAt) isChanged = true
    copies.set(project.id, project)
  }
  if (isChanged) announce()
}

export function forgetSharedProjectCopies(projectIds: readonly string[]): void {
  let isChanged = false
  for (const projectId of projectIds) {
    if (copies.get(projectId)) isChanged = true
    copies.set(projectId, null)
  }
  if (isChanged) announce()
}

export function onSharedProjectsChanged(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function announce(): void {
  for (const listener of listeners) listener()
}
