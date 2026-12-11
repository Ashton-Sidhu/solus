import type { CheckoutAsset } from "@solus-mobile/features/files/checkout-files";
import type { AssetResource } from "@solus-mobile/lib/client/contracts/assets";
import { settle } from "@solus-mobile/lib/settle";

import { solus } from "../../runtime";
import { readUploadAttachmentId } from "@solus-mobile/features/files/lib/upload-attachment-id";

type AttachmentResource = Extract<AssetResource, { readonly _tag: "attachment" }>;

function attachmentAsset(resource: AttachmentResource): CheckoutAsset {
  const upload = readUploadAttachmentId(resource.attachmentId);
  if (upload) return { cwd: "~", ...upload };
  return {
    cwd: "~",
    assetId: resource.attachmentId,
    ...(resource.fileName && { name: resource.fileName }),
  };
}

export async function refreshAttachmentUrl(
  hostId: string | null,
  resource: AttachmentResource,
): Promise<string | null> {
  if (hostId === null) return null;
  const signed = await settle(() => solus.files.signAsset(hostId, attachmentAsset(resource)));
  return signed.ok ? (signed.value?.url ?? null) : null;
}
