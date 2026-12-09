import type { HostOperatingSystem } from "./types";

export interface HostReference {
  serverId: string;
  label: string;
  route?: string;
  system?: HostOperatingSystem;
  address?: string;
  state?: string;
}

function escapeLabel(label: string): string {
  return label.replaceAll("[", "\\[").replaceAll("]", "\\]");
}

function unescapeLabel(label: string): string {
  return label.replaceAll("\\[", "[").replaceAll("\\]", "]");
}

function isSystem(value: string | null): value is HostOperatingSystem {
  return value === "macos" || value === "windows" || value === "linux";
}

export function hostReferenceMarkdown(host: HostReference): string {
  const params = new URLSearchParams({ serverId: host.serverId });
  if (host.route) params.set("route", host.route);
  if (host.system) params.set("system", host.system);
  if (host.address) params.set("address", host.address);
  if (host.state) params.set("state", host.state);
  return `[${escapeLabel(host.label)}](host://ref?${params})`;
}

export function parseHostHref(href: string, label: string): HostReference | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== "host:") return null;
  const serverId = url.searchParams.get("serverId")?.trim();
  if (!serverId) return null;
  const host: HostReference = { serverId, label: unescapeLabel(label) };
  const route = url.searchParams.get("route");
  const system = url.searchParams.get("system");
  const address = url.searchParams.get("address");
  const state = url.searchParams.get("state");
  if (route) host.route = route;
  if (isSystem(system)) host.system = system;
  if (address) host.address = address;
  if (state) host.state = state;
  return host;
}

const HOST_LINK_SOURCE = String.raw`\[((?:\\.|[^\]\\\n])*)\]\((host:\/\/ref\?[^)\s]*)\)`;

export function hostsNamedIn(text: string): HostReference[] {
  const hosts: HostReference[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(new RegExp(HOST_LINK_SOURCE, "g"))) {
    const host = parseHostHref(match[2]!, match[1]!);
    if (!host || seen.has(host.serverId)) continue;
    seen.add(host.serverId);
    hosts.push(host);
  }
  return hosts;
}

export function hostReferenceContext(text: string, isRunHost?: (host: HostReference) => boolean): string {
  return hostsNamedIn(text)
    .map((host) => {
      const startWork = `give host "${host.serverId}" to a session you start with solus_session_start`;
      const whatToDo = !isRunHost
        ? `To run work on it, ${startWork}. The host you run on needs no host there.`
        : isRunHost(host)
          ? "It is the host you run on: a session you start with solus_session_start runs on it with no host."
          : `It is not the host you run on. To run work on it, ${startWork}.`;
      return `[Referenced Host: "${host.label}" (host: ${host.serverId})]\nThe user means this Solus host. ${whatToDo}`;
    })
    .join("\n\n");
}
