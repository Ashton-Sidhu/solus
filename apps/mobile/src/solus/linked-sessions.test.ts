import type { LinkedSession } from "@solus/contracts/linked-sessions";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId } from "@t3tools/contracts";
import { AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { relatedSessions } from "./linked-sessions";

const host = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    scope: "org-a",
    subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); },
    changeScope: (scope: string) => {
      host.scope = scope;
      listeners.forEach(listener => listener());
    },
    read: vi.fn<() => Promise<LinkedSession[]>>(),
  };
});
vi.mock("./runtime", () => ({
  solus: {
    account: { changes: { subscribe: host.subscribe } },
    sessionCache: { scope: () => host.scope },
    connections: {
      state: () => ({ readiness: "ready", sessionGeneration: 1 }),
      may: () => true,
      changes: { subscribe: host.subscribe },
    },
  },
}));
vi.mock("./source-control", () => ({ sourceControlApi: () => ({ linkedSessions: host.read }) }));
vi.mock("../state/mobile-host", async () => {
  const { Atom } = await import("effect/reactivity");
  const absent = Atom.make(null);
  return { mobileHost: () => absent };
});

const row = (sessionId: string): LinkedSession => ({
  sessionId, projectPath: "/app", title: sessionId, archivedAt: null, settled: false,
});

it("shares the warm result and rejects a previous account's late result", async () => {
  const registry = AtomRegistry.make();
  const unmounts: Array<() => void> = [];
  const environmentId = EnvironmentId.make("host");
  const target = relatedSessions(environmentId, { kind: "issue", taskId: "github:42" });
  const late = relatedSessions(environmentId, { kind: "pull-request", url: "https://github.com/acme/app/pull/42" });
  host.read.mockResolvedValueOnce([row("org-a")]);
  try {
    unmounts.push(registry.mount(target));
    expect(await executeAtomQuery(registry, target)).toMatchObject({ value: { threads: [{ id: "org-a" }] } });
    expect(await executeAtomQuery(registry, target)).toMatchObject({ value: { threads: [{ id: "org-a" }] } });
    expect(host.read).toHaveBeenCalledTimes(1);

    let release!: (rows: LinkedSession[]) => void;
    let started!: () => void;
    const sent = new Promise<void>(resolve => { started = resolve; });
    host.read.mockImplementationOnce(() => new Promise(resolve => { release = resolve; started(); }));
    unmounts.push(registry.mount(late));
    await sent;
    host.read.mockResolvedValue([row("org-b")]);
    host.changeScope("org-b");
    expect(await executeAtomQuery(registry, late)).toMatchObject({ value: { threads: [{ id: "org-b" }] } });
    release([row("org-a-late")]);
    expect(await executeAtomQuery(registry, late)).toMatchObject({ value: { threads: [{ id: "org-b" }] } });
  } finally {
    unmounts.forEach(unmount => unmount());
    registry.dispose();
  }
});
