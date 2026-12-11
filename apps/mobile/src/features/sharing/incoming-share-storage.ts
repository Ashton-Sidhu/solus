import type { File } from "expo-file-system";

import { decodeIncomingShareDraft, type IncomingShareDraft } from "./incoming-share-model";

const INCOMING_SHARE_DIRECTORY = "incoming-shares";

function storageFailure(
  operation: "load" | "write" | "remove",
  shareId: string | null,
  cause: unknown,
): Error {
  return new Error(
    `Incoming share storage operation ${operation} failed for ${shareId ?? "unknown"}.`,
    { cause },
  );
}

function fileName(shareId: string): string {
  return `${encodeURIComponent(shareId)}.json`;
}

async function getDirectory() {
  const { Directory, Paths } = await import("expo-file-system");
  const directory = new Directory(Paths.document, INCOMING_SHARE_DIRECTORY);
  directory.create({ idempotent: true, intermediates: true });
  return directory;
}

async function getFile(shareId: string, suffix = "") {
  const { File } = await import("expo-file-system");
  return new File(await getDirectory(), `${fileName(shareId)}${suffix}`);
}

async function readSavedDraft(file: File) {
  try {
    return { file, draft: decodeIncomingShareDraft(JSON.parse(await file.text()) as unknown) };
  } catch (cause) {
    const { File } = await import("expo-file-system");
    const backup = new File(file.parentDirectory, `${file.name}.bak`);
    if (!backup.exists) throw cause;
    return {
      file: backup,
      draft: decodeIncomingShareDraft(JSON.parse(await backup.text()) as unknown),
    };
  }
}

export async function loadIncomingShareDrafts(options?: {
  readonly strict?: boolean;
}): Promise<ReadonlyArray<IncomingShareDraft>> {
  try {
    const { File } = await import("expo-file-system");
    const drafts: IncomingShareDraft[] = [];
    for (const entry of (await getDirectory()).list()) {
      if (!(entry instanceof File)) continue;
      if (entry.name.endsWith(".json.bak")) {
        if (new File(entry.parentDirectory, entry.name.slice(0, -4)).exists) continue;
      } else if (!entry.name.endsWith(".json")) {
        continue;
      }
      try {
        drafts.push((await readSavedDraft(entry)).draft);
      } catch (cause) {
        if (options?.strict) {
          throw cause;
        }
        console.warn(
          "[incoming-share] ignored invalid persisted share",
          storageFailure("load", null, cause),
        );
      }
    }
    return drafts.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  } catch (cause) {
    throw storageFailure("load", null, cause);
  }
}

export async function writeIncomingShareDraft(draft: IncomingShareDraft): Promise<void> {
  try {
    const file = await getFile(draft.id);
    const backup = await getFile(draft.id, ".bak");
    const temp = await getFile(draft.id, ".tmp");
    temp.create({ intermediates: true, overwrite: true });
    await temp.write(JSON.stringify(draft));
    if (file.exists) {
      const saved = await readSavedDraft(file).catch(() => undefined);
      if (!saved || saved.file === file) file.copySync(backup, { overwrite: true });
    }
    temp.moveSync(file, { overwrite: true });
    try {
      if (backup.exists) backup.delete();
    } catch {
    }
  } catch (cause) {
    throw storageFailure("write", draft.id, cause);
  }
}

export async function removeIncomingShareDraft(shareId: string): Promise<void> {
  try {
    for (const suffix of [".tmp", ".bak", ""]) {
      const file = await getFile(shareId, suffix);
      if (file.exists) file.delete();
    }
  } catch (cause) {
    throw storageFailure("remove", shareId, cause);
  }
}
