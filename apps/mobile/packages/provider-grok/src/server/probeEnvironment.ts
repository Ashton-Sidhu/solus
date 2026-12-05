import { providerProbeEnvironment } from "@t3tools/provider-core/server/snapshotProbe";

export function grokProbeEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...providerProbeEnvironment(environment), GROK_DISABLE_AUTOUPDATER: "1" };
}
