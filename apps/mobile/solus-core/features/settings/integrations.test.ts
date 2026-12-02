import { describe, expect, it } from "vite-plus/test";
import { connectStarted, connectsThroughCloud } from "./integrations";

describe("a server that runs a vendor's CLI", () => {
  it("opens its setup when the host answers Connect, because the host owns the steps", () => {
    expect(connectStarted({ kind: "cli", integrationId: "int-cli" }, "Atlassian")).toEqual({
      step: "setup",
      integrationId: "int-cli",
    });
  });

  it("signs in on its host for a person with a Solus account, because the CLI home holds the sign-in", () => {
    const target = { id: "int-cli", name: "Atlassian", url: "solus:atlassian-cli", auth: { kind: "cli" } as const };
    expect(connectsThroughCloud(target, "user-1")).toBe(false);
  });
});
