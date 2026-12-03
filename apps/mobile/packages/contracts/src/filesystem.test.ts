import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  FilesystemBrowseError,
  FilesystemBrowseInput,
  FilesystemGetMetadataInput,
} from "./filesystem.ts";

describe("filesystem request paths", () => {
  const deepPath = `/${"directory/".repeat(409)}notes`;

  it("accepts a 4096-character browse path and working directory", () => {
    expect(deepPath.length).toBe(4096);
    const decode = Schema.decodeUnknownSync(FilesystemBrowseInput);
    expect(decode({ partialPath: deepPath })).toEqual({ partialPath: deepPath });
    expect(decode({ partialPath: "./child", cwd: deepPath })).toEqual({
      partialPath: "./child",
      cwd: deepPath,
    });
    expect(() => decode({ partialPath: deepPath + "x" })).toThrow();
    expect(() => decode({ partialPath: "./child", cwd: deepPath + "x" })).toThrow();
  });

  it("accepts a deep file alongside a short file in a metadata batch", () => {
    const decode = Schema.decodeUnknownSync(FilesystemGetMetadataInput);
    const input = { paths: ["/work/short.txt", deepPath] };
    expect(decode(input)).toEqual(input);
    expect(() => decode({ paths: [deepPath + "x"] })).toThrow();
  });
});

describe("FilesystemBrowseError", () => {
  it("derives a stable message from browse context while retaining the cause", () => {
    const cause = new Error("sensitive filesystem detail");
    const error = new FilesystemBrowseError({
      cwd: "/workspace",
      partialPath: "./src/mai",
      failure: "read_directory_failed",
      parentPath: "/workspace/src",
      cause,
    });

    expect(error.message).toBe("Failed to browse filesystem path './src/mai' from '/workspace'.");
    expect(error.message).not.toContain(cause.message);
    expect(error.cause).toBe(cause);
  });

  it("decodes legacy message-only errors during rolling upgrades", () => {
    const decodeError = Schema.decodeUnknownSync(FilesystemBrowseError);
    const error = decodeError({
      _tag: "FilesystemBrowseError",
      message: "Legacy filesystem browse failure.",
    });

    expect(error.message).toBe("Legacy filesystem browse failure.");
    expect(error.partialPath).toBeUndefined();
    expect(error.failure).toBeUndefined();
  });
});
