import type { Attribution } from '@solus/contracts/user'

export interface WorkLiveBridge {
  flush(workId: string): Promise<void>
  write(workId: string, by: Attribution | null, run: () => Promise<string>): Promise<void>
}

let installed: WorkLiveBridge | null = null

export function installWorkLiveBridge(bridge: WorkLiveBridge): () => void {
  installed = bridge
  return () => { if (installed === bridge) installed = null }
}

export function workLiveBridge(): WorkLiveBridge | null {
  return installed
}
