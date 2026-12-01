import { beforeEach, expect, it, vi } from "vite-plus/test";
import { pickComposerFiles } from "@solus-mobile/features/threads/composer-attachment-pickers";
import { attachmentKind } from "@solus/contracts/media-types";

const native = vi.hoisted(() => ({
  pickDocuments: vi.fn(),
  renderPhoto: vi.fn(),
}));

vi.mock("expo-document-picker", () => ({ getDocumentAsync: native.pickDocuments }));
vi.mock("expo-file-system", () => ({
  File: class {
    constructor(readonly uri: string) {}
    size = 100;
    type = "";
  },
}));
vi.mock("../lib/composerImageFit", () => ({ renderPhoto: native.renderPhoto }));

beforeEach(() => vi.resetAllMocks());

it("uses T3 media detection for generic files and respects definite document types", async () => {
  native.pickDocuments.mockResolvedValue({
    canceled: false,
    assets: [
      { name: "photo.png", uri: "file:///photo", mimeType: "application/octet-stream" },
      { name: "video.mkv", uri: "file:///video", mimeType: null },
      { name: "paper.png", uri: "file:///document", mimeType: "application/pdf" },
    ],
  });

  expect((await pickComposerFiles()).map(attachmentKind)).toMatchObject([
    { type: "image", mimeType: "image/png" },
    { type: "file", mimeType: "video/x-matroska", isVideo: true },
    { type: "file", mimeType: "application/pdf", isVideo: false },
  ]);
});

it("prepares HEIC from Files before sending it", async () => {
  native.pickDocuments.mockResolvedValue({
    canceled: false,
    assets: [{ name: "photo.heic", uri: "file:///photo.heic", mimeType: "image/heic" }],
  });
  native.renderPhoto.mockResolvedValue({ uri: "file:///preview.jpg" });

  expect(await pickComposerFiles()).toMatchObject([
    { name: "photo.jpg", uri: "file:///preview.jpg", mimeType: "image/jpeg" },
  ]);
});
