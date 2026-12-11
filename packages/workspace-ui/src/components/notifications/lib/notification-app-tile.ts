import { z } from "zod";
import { appMonogram, appTileHue } from "@solus/client-core/app-tile";
import type { AppSummary } from "@solus/contracts/apps";
import type { NotificationSubject, NotificationSubjectOf } from "@solus/contracts/notifications";
import { appIconsStore, svgImageUrl } from "../../../contexts/apps/app-icons.store.svelte";
import { appShortcutIconPng } from "../../../contexts/apps/app-shortcut-icon";
import { appsStore } from "../../../contexts/apps/apps.store.svelte";
import type { NotificationAlertIcon } from "../../../contexts/notifications/notification-hub.store.svelte";
import AppTile from "../../app/AppTile.svelte";

export interface NotificationAppTile {
  monogram: string;
  hue: number;
  iconUrl: string | null;
}

function tileOf(subject: NotificationSubjectOf<"app">, app: AppSummary | undefined, iconUrl: string | null): NotificationAppTile {
  return { monogram: appMonogram(subject.name), hue: appTileHue(app ?? { id: subject.appId, colorHue: null }), iconUrl };
}

export function notificationAppTile(subject: NotificationSubject, serverId: string | undefined): NotificationAppTile | null {
  if (subject.kind !== "app" || !serverId) return null;
  const app = appsStore.find(serverId, subject.appId)?.app;
  return tileOf(subject, app, app ? appIconsStore.urlFor(serverId, app) : null);
}

export async function notificationAlertIcon(subject: NotificationSubject, serverId: string): Promise<NotificationAlertIcon | null> {
  if (subject.kind !== "app") return null;
  if (!appsStore.find(serverId, subject.appId)) await appsStore.load(serverId);
  const app = appsStore.find(serverId, subject.appId)?.app;
  const svg = app ? await appIconsStore.svgFor(serverId, app) : null;
  const tile = tileOf(subject, app, svg && svgImageUrl(svg));
  return {
    toast: (internals) => AppTile(internals, tile),
    systemAlert: async () => pngUrl(await appShortcutIconPng({ ...tile, svg })),
  };
}

function pngUrl(png: ArrayBuffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(z.string().parse(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([png], { type: "image/png" }));
  });
}
