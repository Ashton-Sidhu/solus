/** The host owns the folder and checks the caller's last view before moving it. */
export interface SessionWorkspaceRequest {
  sessionId: string
  move?: {
    from: string
    folder: string | null
    onlyIfMissing?: boolean
  }
}

export interface SessionWorkspaceState {
  cwd: string
  projectRoot: string | null
  missing: boolean
  busy: boolean
  moved: boolean
  initialPath?: string
}
