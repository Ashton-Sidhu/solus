import type { HostApi } from "@solus/client-core/host-api";
import type { DirectoryEntry } from "@solus/contracts/types";
import { joinBrowsePath, type BrowsePathPlatform } from "./browse-path";

export type DirectoryEdit =
  | { kind: "rename"; entry: DirectoryEntry; name: string }
  | { kind: "trash"; entry: DirectoryEntry }
  | { kind: "delete"; entry: DirectoryEntry };

export type DirectoryChange =
  | { kind: "created"; path: string; name: string }
  | { kind: "renamed"; entry: DirectoryEntry; path: string; name: string }
  | { kind: "removed"; entry: DirectoryEntry };

const NEW_FOLDER_NAME = "untitled folder";
const HOST_UNREACHABLE = "Couldn’t reach the host. Check the connection and try again.";

export function folderNameProblem(
  name: string,
  siblingNames: readonly string[],
  currentName?: string,
): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Enter a name.";
  if (trimmed === "." || trimmed === "..") return "That name is reserved.";
  if (trimmed.includes("/") || trimmed.includes("\\")) return "A name can’t contain / or \\.";
  if (trimmed !== currentName && siblingNames.includes(trimmed)) {
    return "Something with that name already exists here.";
  }
  return null;
}

export function newFolderName(siblingNames: readonly string[], preferredName = ""): string {
  if (preferredName && !folderNameProblem(preferredName, siblingNames)) return preferredName.trim();
  const taken = new Set(siblingNames.map((name) => name.toLowerCase()));
  let name = NEW_FOLDER_NAME;
  for (let count = 2; taken.has(name); count++) name = `${NEW_FOLDER_NAME} ${count}`;
  return name;
}

interface DirectoryEditsOptions {
  api: () => HostApi;
  directory: () => string;
  platform: () => BrowsePathPlatform;
  siblingNames: () => readonly string[];
  onChanged: (change: DirectoryChange) => void;
}

export class DirectoryEdits {
  edit = $state<DirectoryEdit | null>(null);
  isBusy = $state(false);
  error = $state<string | null>(null);
  #running: Promise<void> | null = null;

  constructor(private readonly options: DirectoryEditsOptions) {}

  get nameProblem(): string | null {
    const edit = this.edit;
    if (edit?.kind === "rename") {
      return folderNameProblem(edit.name, this.options.siblingNames(), edit.entry.name);
    }
    return null;
  }

  async createFolder(preferredName = ""): Promise<string | null> {
    if (this.isBusy) return null;
    this.cancel();
    this.isBusy = true;
    const directory = this.options.directory();
    const name = newFolderName(this.options.siblingNames(), preferredName);
    try {
      const target = joinBrowsePath(directory, name, this.options.platform());
      const result = await this.options.api().createDirectory(target);
      if (result.error) return result.error;
      if (this.options.directory() === directory) {
        this.options.onChanged({ kind: "created", path: result.path, name });
      }
      return null;
    } catch {
      return HOST_UNREACHABLE;
    } finally {
      this.isBusy = false;
    }
  }

  startRename(entry: DirectoryEntry): void {
    this.#start({ kind: "rename", entry, name: entry.name });
  }

  startTrash(entry: DirectoryEntry): void {
    this.#start({ kind: "trash", entry });
  }

  setName(name: string): void {
    if (this.edit?.kind === "rename") this.edit.name = name;
    this.error = null;
  }

  cancel(): void {
    this.edit = null;
    this.error = null;
  }

  commit(): Promise<void> {
    this.#running ??= this.#commit().finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  async settled(): Promise<void> {
    await this.#running;
  }

  #start(edit: DirectoryEdit): void {
    if (this.#running) return;
    this.edit = edit;
    this.error = null;
  }

  async #commit(): Promise<void> {
    const edit = this.edit;
    if (!edit || this.isBusy || this.nameProblem) return;
    this.isBusy = true;
    this.error = null;
    const directory = this.options.directory();
    try {
      const outcome = await this.#run(edit, directory);
      if (outcome.error !== null) {
        if (this.edit === edit) this.error = outcome.error;
        return;
      }
      if (this.edit === edit) this.edit = null;
      if (outcome.change && this.options.directory() === directory) this.options.onChanged(outcome.change);
    } catch {
      if (this.edit === edit) this.error = HOST_UNREACHABLE;
    } finally {
      this.isBusy = false;
    }
  }

  async #run(
    edit: DirectoryEdit,
    directory: string,
  ): Promise<{ error: string | null; change: DirectoryChange | null }> {
    const api = this.options.api();
    if (edit.kind === "rename") {
      const name = edit.name.trim();
      if (name === edit.entry.name) return { error: null, change: null };
      const toPath = joinBrowsePath(directory, name, this.options.platform());
      const result = await api.mutateHostPath({ op: "rename", path: edit.entry.path, toPath });
      return result.ok
        ? { error: null, change: { kind: "renamed", entry: edit.entry, path: result.path, name } }
        : { error: result.error, change: null };
    }
    const result = await api.mutateHostPath({ op: edit.kind, path: edit.entry.path });
    if (!result.ok && result.trashUnavailable) {
      this.edit = { kind: "delete", entry: edit.entry };
      return { error: null, change: null };
    }
    return result.ok
      ? { error: null, change: { kind: "removed", entry: edit.entry } }
      : { error: result.error, change: null };
  }
}
