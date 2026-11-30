import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type ImageHarness = { loadEnd?: () => void };
const images = vi.hoisted((): ImageHarness => ({}));

vi.mock("react-native", () => ({
  Image: (props: { onLoadEnd?: () => void }) => {
    images.loadEnd = props.onLoadEnd;
    return <img />;
  },
  Pressable: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("./ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => <progress /> }));
vi.mock("./ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("./ui/AppText", () => ({ AppText: ({ children }: { children?: ReactNode }) => children }));
vi.mock("./ui/FilePreviewGallery", () => ({
  FilePreviewGallery: ({ children }: { children?: ReactNode }) => children,
  useFilePreviewGallery: () => <Source,>(source: Source) => source,
}));
vi.mock("./ui/NativePresentation", () => ({
  PresentationSource: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("./VideoAttachmentTile", () => ({ VideoAttachmentTile: () => null }));
vi.mock("./PierreEntryIcon", () => ({ PierreEntryIcon: () => null }));
vi.mock("../lib/composerImageGallery", () => ({ composerImageGallery: () => [] }));
vi.mock("../lib/composerImagePreview", () => ({
  MaterializedPreviewKey: class {},
  materializedPreviewAtom: () => undefined,
}));
vi.mock("../lib/sentImageHandoff", () => ({ rememberDraftImage: vi.fn() }));
vi.mock("../state/composer-attachment-uploads", () => ({
  retryComposerAttachmentUpload: vi.fn(),
  useComposerAttachmentUploadState: () => undefined,
}));
vi.mock("@solus-mobile/features/conversation/lib/attachments", () => ({
  attachmentTransferProgress: () => undefined,
  subscribeAttachmentTransfers: () => () => {},
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => undefined }));
vi.mock("../lib/composerImages", () => ({ isFileBackedComposerAttachment: () => false }));
vi.mock("../lib/composerAttachmentFiles", () => ({ resolveOwnedComposerAttachmentFileUri: () => null }));
vi.mock("../lib/filePreview", () => ({ isPdfFile: () => false }));
vi.mock("expo-file-system", () => ({ Paths: { document: { uri: "file:///documents/" } } }));

import { ComposerAttachmentStrip } from "./ComposerAttachmentStrip";

it("keeps a pasted image's spinner until the image is decoded, so its tile is never empty", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const spinners = () => container.querySelectorAll("progress").length;
  const render = (pendingImageCount: number, attachments: number) =>
    act(() =>
      root.render(
        <ComposerAttachmentStrip
          onRemove={() => {}}
          pendingImageCount={pendingImageCount}
          attachments={Array.from({ length: attachments }, () => ({
            type: "image" as const,
            id: "pasted",
            name: "pasted-image.png",
            mimeType: "image/png",
            sizeBytes: 1,
            previewUri: "file:///tmp/pasted-image.png",
            uploading: true,
          }))}
        />,
      ),
    );

  render(1, 0);
  expect(spinners()).toBe(1);
  // The prepared file replaces the placeholder; the image has not been decoded yet.
  render(0, 1);
  expect(spinners()).toBe(1);
  act(() => images.loadEnd!());
  expect(spinners()).toBe(0);
  act(() => root.unmount());
});
