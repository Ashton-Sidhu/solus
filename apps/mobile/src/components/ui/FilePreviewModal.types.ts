import type { AssetResource } from "@solus-mobile/lib/client/contracts/assets";

import type { FileBackedComposerAttachment } from "../../lib/composerImages";
import type { AttachPreviewFile, MediaActionsSource } from "../../lib/mediaActionsSource";

interface FilePreviewMetadata {
  readonly kind: "image" | "pdf" | "document";
  readonly mimeType?: string;
  readonly name?: string;
  readonly sourceIdentifier?: string;
  readonly srcFragment?: string;
  readonly actionsSource?: MediaActionsSource;
  readonly onAnnotate?: (() => void) | undefined;
}

export type FilePreviewItem = FilePreviewMetadata &
  (
    | { readonly uri: string }
    | { readonly attachment: FileBackedComposerAttachment }
    | {
        readonly environmentId: string;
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

export type AttachPreviewImage = (environmentId: string | undefined, load: (signal: AbortSignal) => Promise<{
  readonly uri: string;
  readonly name: string;
  readonly dispose: () => void;
} | { readonly name: string; readonly pngBase64: string } | null>) => Promise<boolean>;

export interface FilePreviewImages {
  readonly kind: "image";
  readonly images: readonly FilePreviewImage[];
  readonly selectedIndex: number;
  readonly onAttachImage?: ((image: FilePreviewImage) => void) | undefined;
}

export type ResolvedFilePreviewSource = ResolvedFilePreviewDocument | FilePreviewImages;

export interface FilePreviewModalProps {
  readonly source: FilePreviewSource | null;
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
