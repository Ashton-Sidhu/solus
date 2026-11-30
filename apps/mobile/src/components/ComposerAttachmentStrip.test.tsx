import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

type ImageLoad = { nativeEvent: { source: { width: number; height: number } } };
type ImageHarness = { load?: () => void };
const images = vi.hoisted((): ImageHarness => ({}));
type TransferHarness = { progress?: number };
const transfer = vi.hoisted((): TransferHarness => ({}));

vi.mock("react-native", () => ({
  Image: (props: {
    source?: { uri: string };
    onLoad?: (event: ImageLoad) => void;
    onLoadEnd?: () => void;
  }) => {
    images.load = () => {
      props.onLoad?.({ nativeEvent: { source: { width: 1290, height: 2796 } } });
      props.onLoadEnd?.();
    };
    return <img src={props.source?.uri} />;
  },
  Pressable: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("react-native-reanimated", () => {
  const animation = { delay: () => animation, duration: () => animation, reduceMotion: () => animation };
  return {
    default: { View: ({ children }: { children?: ReactNode }) => <div>{children}</div> },
    FadeOut: animation,
    ReduceMotion: { System: "system" },
  };
});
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
vi.mock("../state/composer-attachment-uploads", () => ({
  retryComposerAttachmentUpload: vi.fn(),
  useComposerAttachmentUploadState: () => undefined,
}));
vi.mock("@solus-mobile/features/conversation/lib/attachments", () => ({
  attachmentTransferProgress: () => transfer.progress,
  subscribeAttachmentTransfers: () => () => {},
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => undefined }));
vi.mock("../lib/composerImages", () => ({ isFileBackedComposerAttachment: () => false }));
vi.mock("../lib/composerAttachmentFiles", () => ({ resolveOwnedComposerAttachmentFileUri: () => null }));
vi.mock("../lib/filePreview", () => ({ isPdfFile: () => false }));
vi.mock("expo-file-system", () => ({ Paths: { document: { uri: "file:///documents/" } } }));

import { ComposerAttachmentStrip } from "./ComposerAttachmentStrip";

const pastedUri = "file:///tmp/pasted-image.png";
const pastedImage = (uploading: boolean) => ({
  type: "image" as const,
  id: "pasted",
  name: "pasted-image.png",
  mimeType: "image/png",
  sizeBytes: 1,
  previewUri: pastedUri,
  uploading,
});

function setup() {
  const container = document.createElement("div");
  const root = createRoot(container);
  return {
    container,
    spinners: () => container.querySelectorAll("progress").length,
    render: (props: {
      pendingImageCount?: number;
      pendingImageUris?: ReadonlyArray<string>;
      attachments?: ReadonlyArray<ReturnType<typeof pastedImage>>;
    }) =>
      act(() =>
        root.render(
          <ComposerAttachmentStrip
            environmentId={EnvironmentId.make("host")}
            onRemove={() => {}}
            pendingImageCount={props.pendingImageCount}
            pendingImageUris={props.pendingImageUris}
            attachments={props.attachments ?? []}
          />,
        ),
      ),
    [Symbol.dispose]() {
      act(() => root.unmount());
    },
  };
}

it("shows a pasted image in its placeholder as soon as the editor wrote its file", () => {
  using strip = setup();
  // Before the file exists there is only a spinner.
  strip.render({ pendingImageCount: 1 });
  expect(strip.container.querySelector("img")).toBeNull();
  expect(strip.spinners()).toBe(1);
  strip.render({ pendingImageCount: 1, pendingImageUris: [pastedUri] });
  expect(strip.container.querySelector("img")?.getAttribute("src")).toBe(pastedUri);
  expect(strip.spinners()).toBe(1);
});

it("keeps a progress layer over a pasted image until it is decoded, and not again when its tile mounts again", () => {
  using strip = setup();
  strip.render({ attachments: [pastedImage(false)] });
  expect(strip.spinners()).toBe(1);
  act(() => images.load!());
  expect(strip.spinners()).toBe(0);

  // The composer mounts new tiles when it switches between its full and compact rows.
  strip.render({});
  strip.render({ attachments: [pastedImage(false)] });
  expect(strip.spinners()).toBe(0);
});

it("shows the upload percentage over the image until the upload ends", () => {
  using strip = setup();
  transfer.progress = undefined;
  strip.render({ attachments: [pastedImage(true)] });
  expect(strip.container.querySelector("img")?.getAttribute("src")).toBe(pastedUri);
  expect(strip.spinners()).toBe(1);
  transfer.progress = 0.42;
  strip.render({ attachments: [{ ...pastedImage(true) }] });
  expect(strip.container.textContent).toContain("42%");
  act(() => images.load!());
  strip.render({ attachments: [pastedImage(false)] });
  expect(strip.container.textContent).not.toContain("%");
  expect(strip.spinners()).toBe(0);
});
