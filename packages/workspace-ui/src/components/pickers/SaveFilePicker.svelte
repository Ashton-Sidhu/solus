<script lang="ts">
  import type { HostApi } from "@solus/client-core/host-api";
  import type { IpcContext } from "@solus/contracts/types";
  import { toasts } from "../../lib/toasts";
  import DirectoryPicker from "./DirectoryPicker.svelte";

  interface Props {
    open: boolean;
    onClose: () => void;
    api: HostApi;
    serverId: string;
    ctx: IpcContext;
    initialPath: string;
    fileName: string;
    content?: string;
    encoding?: "utf8" | "base64";
    onPick?: (path: string) => Promise<void>;
    title?: string;
  }

  let {
    open,
    onClose,
    api,
    serverId,
    ctx,
    initialPath,
    fileName,
    content = "",
    encoding = "utf8",
    onPick,
    title = "Save a copy",
  }: Props = $props();

  let saving = $state(false);

  async function save(path: string) {
    if (saving) return;
    saving = true;
    try {
      if (onPick) {
        await onPick(path);
        onClose();
        return;
      }
      const result = await api.writeFile(ctx, { path, contents: content, encoding, destination: "host" });
      if (!result.ok) {
        toasts.error("Couldn't save the file", { description: result.error });
        return;
      }
      toasts.success("Saved", { description: result.displayPath });
      onClose();
    } catch (error) {
      toasts.error("Couldn't save the file", {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      saving = false;
    }
  }
</script>

<DirectoryPicker
  {open}
  {onClose}
  onSelect={(path) => void save(path)}
  {initialPath}
  {title}
  {fileName}
  actionLabel={saving ? "Saving…" : "Save"}
  {api}
  {serverId}
/>
