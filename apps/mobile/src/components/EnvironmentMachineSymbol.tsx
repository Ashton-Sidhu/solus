import { msg, useMessages } from "gt-react-native";

import { SymbolView, type AppSymbolName } from "./ui/AppSymbol";

export const ENVIRONMENT_MACHINE_SYMBOLS = {
  server: "server.rack",
  cloud: "cloud",
  laptop: "laptopcomputer",
} as const satisfies Record<string, AppSymbolName>;

export type HostMachineKind = keyof typeof ENVIRONMENT_MACHINE_SYMBOLS;

const ENVIRONMENT_MACHINE_KIND_LABELS: Record<HostMachineKind, string> = {
  server: msg("Server", { $context: "machine type" }),
  cloud: msg("Cloud VM"),
  laptop: msg("Laptop"),
};

export function EnvironmentMachineSymbol(props: {
  readonly kind: HostMachineKind;
  readonly size: number;
  readonly tintColorClassName: string;
}) {
  const m = useMessages();
  return (
    <SymbolView
      accessibilityLabel={m(ENVIRONMENT_MACHINE_KIND_LABELS[props.kind])}
      name={ENVIRONMENT_MACHINE_SYMBOLS[props.kind]}
      size={props.size}
      tintColorClassName={props.tintColorClassName}
      type="monochrome"
    />
  );
}
