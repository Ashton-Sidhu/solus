import type { ImageSourcePropType } from "react-native";

import { SOURCE_CONTROL_LINK_ICON_SOURCES } from "./markdownLinkIcons.generated";

export interface MarkdownLinkIcon {
  readonly source: ImageSourcePropType;
  readonly tints: boolean;
}

const SOURCE_CONTROL_PUBLIC_HOSTS: ReadonlyArray<{
  readonly host: string;
  readonly kind: string;
  readonly tints: boolean;
}> = [
  { host: "github.com", kind: "github", tints: true },
  { host: "origin.cursor.com", kind: "cursor-origin", tints: true },
  { host: "gitlab.com", kind: "gitlab", tints: false },
  { host: "git.cafe", kind: "gitcafe", tints: false },
  { host: "codeberg.org", kind: "forgejo", tints: false },
  { host: "bitbucket.org", kind: "bitbucket", tints: false },
];

export function markdownLinkIcon(host: string): MarkdownLinkIcon | null {
  const lower = host.toLowerCase();
  const match = SOURCE_CONTROL_PUBLIC_HOSTS.find(
    (entry) => lower === entry.host || lower.endsWith(`.${entry.host}`),
  );
  const source = match && SOURCE_CONTROL_LINK_ICON_SOURCES[match.kind];
  return match && source ? { source, tints: match.tints } : null;
}
