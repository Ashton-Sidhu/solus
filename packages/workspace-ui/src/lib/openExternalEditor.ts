import type { EditorId, IpcContext, TerminalAppId } from "@solus/contracts/types";
import type { HostApi } from "@solus/client-core/host-api";
import { toAbsoluteFilePaths } from "./changedFiles";
import { openWorkspaceEditor, workspaceOpenState } from "./workspace-open";

/** Whether this client can open a file of `serverId` in the configured editor, so a surface offers the action only where it works. */
export function canOpenInConfiguredEditor(serverId: string | undefined, editorId: EditorId | null): boolean {
  if (!serverId || !editorId) return false;
  return workspaceOpenState(serverId).editors.some((editor) => editor.id === editorId);
}

export function openInConfiguredEditor(
  _ctx: IpcContext,
  opts: {
    api?: HostApi;
    serverId?: string;
    filePaths: readonly string[];
    cwd?: string | null;
    editorId: EditorId | null;
    fallbackTerminalId?: TerminalAppId | null;
  },
): boolean {
  const { editorId, serverId } = opts;
  if (!serverId || !editorId || opts.filePaths.length === 0) return false;
  if (!canOpenInConfiguredEditor(serverId, editorId)) return false;
  const cwd = opts.cwd || undefined;
  const paths = toAbsoluteFilePaths(opts.filePaths, cwd);
  void openWorkspaceEditor({
    serverId,
    editorId,
    filePaths: paths,
    cwd,
    fallbackTerminalId: opts.fallbackTerminalId,
  });
  return true;
}
