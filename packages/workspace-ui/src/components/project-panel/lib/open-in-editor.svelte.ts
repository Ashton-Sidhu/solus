import type { EditorId } from '@solus/contracts/types'
import { codebasesStore, getSessionEnvironmentStore, getWorkspaceContext, hosts } from '../../../contexts'
import { codebaseOf, runHost } from '../../../contexts/workspace/run-location'
import { requestInputFocus } from '../../../lib/inputFocus'
import { hasSessionStarted } from '../../../lib/sessionUtils'
import { toasts } from '../../../lib/toasts'
import {
  openWorkspaceEditor,
  openWorkspaceTerminal,
  workspaceEditorOpensByLink,
  workspaceOpenState,
  workspaceOpenUnavailableMessage,
} from '../../../lib/workspace-open'
import { codebaseMembersOn } from './git-repositories'
import { editorFolders, editorFoldersTooltip, openInTarget, type OpenInTarget } from './open-in'

/**
 * The editor of one run: the apps that can open its folders, the one the
 * person chose, and the folders that it opens. The choice is the code editor
 * of Settings: the "Open in" row, its menu, and the folders menu of the
 * Environment card read and change that one setting. Construct it in
 * a component: it reads the workspace context.
 */
export class OpenInEditor {
  readonly #workspace = getWorkspaceContext()
  readonly #environments = getSessionEnvironmentStore()

  constructor(private readonly input: { readonly sourceId: string; readonly active: boolean }) {}

  readonly #run = $derived.by(() => this.#workspace.runFor(this.input.sourceId))
  readonly host = $derived(hosts.get(runHost(this.#run)))
  readonly #environment = $derived(this.#environments.environmentFor(this.#run))
  readonly #state = $derived.by(() => workspaceOpenState(this.host?.id, { readTools: this.input.active }))
  readonly isLocal = $derived(this.#state.isLocal)
  readonly canOpenTerminal = $derived(this.#state.canOpenTerminal)
  readonly canCopySshCommand = $derived(this.#state.canCopySshCommand)
  readonly editors = $derived(this.#state.editors)
  readonly canOpen = $derived(this.canOpenTerminal || this.canCopySshCommand || this.editors.length > 0)
  readonly target: OpenInTarget = $derived(
    openInTarget(this.#workspace.settings.defaultEditor, this.editors, this.canOpenTerminal || this.canCopySshCommand),
  )
  readonly editor = $derived(this.editors.find((item) => item.id === this.target))
  readonly isLoading = $derived(this.#state.isLoading)
  readonly hasToolsError = $derived(this.#state.hasToolsError)
  readonly unavailableTooltip = $derived(workspaceOpenUnavailableMessage(this.#state.unavailableReason))
  readonly workingFolder = $derived(this.#environment.checkout?.worktreePath || this.#environment.cwd)
  readonly hasFolder = $derived(!!this.workingFolder)

  /** The other folders of the run on its host: the granted session folders, or the members of the codebase of a draft. */
  readonly #otherFolders = $derived.by((): string[] => {
    const session = this.#workspace.sessionFor(this.input.sourceId)
    if (session && hasSessionStarted(session)) {
      return (session.sessionFolders ?? []).filter((folder) => folder.granted).map((folder) => folder.path)
    }
    const codebaseId = codebaseOf(this.#run)
    const serverId = this.host?.id
    if (!codebaseId || !serverId) return []
    return codebaseMembersOn(codebasesStore.membersOf(codebaseId), serverId)
      .filter((member) => member.state !== 'missing')
      .map((member) => member.path)
  })

  /** A remote editor opens by link, unless the desktop app can run its command (`workspaceEditorOpensByLink`). */
  readonly #opensByLink = $derived(!this.isLocal && workspaceEditorOpensByLink(this.#state, this.editor))
  /** The folders that the main action gives the chosen editor. */
  readonly folders = $derived(
    this.target === 'terminal' || !this.workingFolder
      ? { paths: this.workingFolder ? [this.workingFolder] : [], leftOut: 0 }
      : editorFolders({ workingFolder: this.workingFolder, otherFolders: this.#otherFolders, editorId: this.target, opensByLink: this.#opensByLink }),
  )
  readonly foldersTooltip = $derived(
    this.target === 'terminal' ? undefined : editorFoldersTooltip(this.folders, { editorName: this.editor?.name ?? this.target, opensByLink: this.#opensByLink }),
  )

  /** Whether this person may open the target on the host. */
  mayOpen(target: OpenInTarget): boolean {
    if (target === 'terminal') return this.canOpenTerminal || this.canCopySshCommand
    return this.editors.some((item) => item.id === target)
  }

  /** The row's menu changes the code editor of Settings. Terminal is no code editor. */
  choose(target: OpenInTarget): void {
    this.#workspace.settings.setDevice('defaultEditor', target === 'terminal' ? null : target)
  }

  /** Opens a terminal in the working folder (locally, over SSH, or copying the SSH command on Web). */
  async openTerminal(): Promise<void> {
    const cwd = this.workingFolder
    if (!cwd || !this.host?.id) return
    const sessionId = this.#workspace.sessionFor(this.input.sourceId)?.id
    await openWorkspaceTerminal({
      serverId: this.host.id,
      cwd,
      sessionId,
      fallbackTerminalId: this.#workspace.settings.fallbackTerminal,
    })
    requestInputFocus()
  }

  /** Opens the folders in the editor. A remote GUI editor opens the first folder via SSH link; a terminal editor runs over SSH. */
  async open(editorId: EditorId, paths: readonly string[]): Promise<void> {
    if (!this.canOpen || paths.length === 0 || !this.host?.id) return
    try {
      const opened = await openWorkspaceEditor({
        serverId: this.host.id,
        editorId,
        filePaths: paths,
        cwd: paths[0],
        fallbackTerminalId: this.#workspace.settings.fallbackTerminal,
      })
      if (!opened) toasts.error(`Could not open ${this.editors.find((item) => item.id === editorId)?.name ?? editorId}`)
    } catch (error) {
      toasts.error(error instanceof Error ? error.message : 'Could not open the editor')
    }
    requestInputFocus()
  }
}
