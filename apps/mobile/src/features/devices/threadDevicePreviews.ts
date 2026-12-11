import type { DeviceHostSummary, DeviceState } from "@solus/contracts/device-types";

export function threadDevicePreviews(state: DeviceState | undefined, sessionId: string) {
  return (state?.previews ?? [])
    .filter((preview) => preview.sessionId === sessionId)
    .map((preview) => {
      const device = state?.devices.find(
        (entry) =>
          entry.deviceHostId === preview.deviceHostId && entry.deviceId === preview.deviceId,
      );
      const host = state?.hosts.find((entry) => entry.deviceHostId === preview.deviceHostId);
      const kind: DeviceHostSummary["kind"] = host?.kind ?? "local";
      return {
        preview,
        kind,
        name: device?.name ?? (preview.platform === "ios" ? "iOS Simulator" : "Android Emulator"),
        description: [device?.version, host?.label].filter(Boolean).join(" · "),
        key: JSON.stringify([preview.deviceHostId, preview.deviceId]),
      };
    });
}

export function selectedThreadDevicePreview<T extends { key: string }>(
  previews: ReadonlyArray<T>,
  selectedKey: string | null | undefined,
) {
  return previews.find((preview) => preview.key === selectedKey) ?? previews[0] ?? null;
}
