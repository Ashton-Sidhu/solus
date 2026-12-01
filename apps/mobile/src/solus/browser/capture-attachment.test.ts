import { beforeEach, expect, it, vi } from "vite-plus/test";
import { attachBrowserCapture } from "./capture-attachment";

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  stage: vi.fn(),
  download: vi.fn(),
  persist: vi.fn(),
  append: vi.fn(),
  openUrl: vi.fn(),
  snapshot: vi.fn(),
}));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: { get: mocks.read } }));
vi.mock("../../state/mobile-host", () => ({
  fileAccountScope: "account",
  mobileHost: () => "host",
}));
vi.mock("../../lib/attachmentDownload", () => ({ downloadAttachmentForPreview: mocks.download }));
vi.mock("../../lib/composerImages", () => ({
  persistComposerAttachmentFile: mocks.persist,
  removePersistedComposerAttachmentFile: vi.fn(),
}));
vi.mock("../attachment-resource", () => ({ attachmentUrl: mocks.openUrl }));
vi.mock("../../state/use-composer-drafts", () => ({
  waitForComposerDraftsLoaded: vi.fn(),
  getComposerDraftSnapshot: mocks.snapshot,
  appendComposerDraftAttachments: mocks.append,
}));

const staged = { hostPath: "/host/upload/clip.mp4", name: "clip.mp4", mimeType: "video/mp4", size: 28 };
const capture = { assetId: "clip.mp4", chat: { sessionId: "thread", token: "receipt" } };
const host = { api: { browserAttachCapture: mocks.stage }, canReadFiles: true };
const account = { key: "account" };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.read.mockImplementation(key => key === "account" ? account : host);
  mocks.stage.mockResolvedValue(staged);
  mocks.openUrl.mockResolvedValue("https://host.test/capture");
  mocks.download.mockResolvedValue({ uri: "file:///cache/clip.mp4", dispose: vi.fn() });
  mocks.persist.mockResolvedValue("file:///draft/clip.mp4");
  mocks.snapshot.mockReturnValue({ attachments: [] });
  mocks.append.mockReturnValue(0);
});

it("adds the staged recording to the matching native draft with its upload reference", async () => {
  await attachBrowserCapture("host", "thread", capture);
  expect(mocks.stage).toHaveBeenCalledWith("thread", "clip.mp4", "receipt");
  expect(mocks.append).toHaveBeenCalledWith("host:thread", [
    expect.objectContaining({
      type: "file",
      fileUri: "file:///draft/clip.mp4",
      uploadedAttachmentId: "upload:thread//host/upload/clip.mp4",
      uploadEnvironmentId: "host",
    }),
  ]);
});

it("refuses another chat and drops a reply from a replaced host connection", async () => {
  await expect(attachBrowserCapture("host", "other-thread", capture)).rejects.toThrow(/another chat/);
  expect(mocks.stage).not.toHaveBeenCalled();

  mocks.stage.mockImplementationOnce(async () => {
    const reconnected = { ...host };
    mocks.read.mockImplementation(key => key === "account" ? account : reconnected);
    return staged;
  });
  await attachBrowserCapture("host", "thread", capture);
  expect(mocks.openUrl).not.toHaveBeenCalled();
  expect(mocks.append).not.toHaveBeenCalled();
});
