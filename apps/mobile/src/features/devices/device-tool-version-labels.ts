import type { DeviceToolVersions } from "@solus/contracts/device-types";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";

export function deviceToolVersionLabels(tools: DeviceToolVersions | undefined): string[] {
  if (!tools) return [m(msg("Device tool versions have not been checked."))];
  return (
    [
      [m(msg("Device hub")), tools.hub],
      [m(msg("Agent tools")), tools.agent],
    ] as const
  ).map(([name, tool]) => {
    const installed = tool.installedVersions.length
      ? tool.installedVersions.join(", ")
      : m(msg("none", { $context: "no installed versions" }));
    return tool.runningVersion
      ? m(
          msg("{name}: installed {installed}; required {required}; running {running}.", {
            name,
            installed,
            required: tool.requiredVersion,
            running: tool.runningVersion,
          }),
        )
      : m(
          msg("{name}: installed {installed}; required {required}.", {
            name,
            installed,
            required: tool.requiredVersion,
          }),
        );
  });
}
