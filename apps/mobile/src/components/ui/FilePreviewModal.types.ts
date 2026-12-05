import type { AssetResource, EnvironmentId } from "@t3tools/contracts";

import type { FileBackedComposerAttachment } from "../../lib/composerImages";
import type { AttachPreviewFile, MediaActionsSource } from "../../lib/mediaActionsSource";

interface FilePreviewMetadata {
  readonly kind: "image" | "pdf" | "document";
  readonly mimeType?: string;
  readonly name?: string;
  readonly sourceIdentifier?: string;
  readonly srcFragment?: string;
  readonly actionsSource?: MediaActionsSource;
}

export type FilePreviewItem = FilePreviewMetadata &
  (
    | { readonly uri: string }
    | { readonly attachment: FileBackedComposerAttachment }
    | {
        readonly environmentId: EnvironmentId;
        readonly resource: AssetResource;
        readonly resolveUrl?: (refresh?: boolean) => Promise<string>;
      }
  );

export type FilePreviewSource = FilePreviewItem & {
  readonly gallery?: readonly FilePreviewItem[];
};

export interface ResolvedFilePreviewDocument extends FilePreviewMetadata {
  readonly kind: "pdf" | "document";
  readonly uri: string;
}

export interface FilePreviewImage extends FilePreviewMetadata {
  readonly uri?: string;
  readonly failed?: boolean;
}

export type AttachPreviewImage = (environmentId: EnvironmentId | undefined, load: (signal: AbortSignal) => Promise<{
  readonly uri: string;
  readonly name: string;
  readonly dispose: () => void;
} | null>) => Promise<void>;

export interface FilePreviewImages {
  readonly kind: "image";
  readonly images: readonly FilePreviewImage[];
  readonly selectedIndex: number;
  readonly onAttachImage?: ((image: FilePreviewImage) => void) | undefined;
}

export type ResolvedFilePreviewSource = ResolvedFilePreviewDocument | FilePreviewImages;

export interface FilePreviewModalProps {
  readonly source: FilePreviewSource | null;
  readonly allowAttach?: boolean;
  readonly onRequestClose: () => void;
  readonly onOpenError?: (error: unknown) => void;
  readonly onAttachFile?: AttachPreviewFile | undefined;
}

export interface FilePreviewViewerProps {
  readonly source: ResolvedFilePreviewSource;
  readonly onRequestClose: () => void;
  readonly onOpenError?: (error: unknown) => void;
  readonly onAttachFile?: AttachPreviewFile | undefined;
  readonly onPresent?: (isFinished: () => boolean) => void;
}
