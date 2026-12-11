import type { ToolIconKind } from "@solus-mobile/features/threads/thread-work-log-presentation";
import { Image } from "expo-image";
import type { ColorValue } from "react-native";

import { type AppSymbolName, SymbolView } from "../../../components/ui/AppSymbol";
import { PullRequestGlyph } from "../../pull-requests/pullRequestGlyphs";

export function workToolSymbol(kind: Exclude<ToolIconKind, "solus">): AppSymbolName {
  switch (kind) {
    case "pull-request":
      return PullRequestGlyph.pullRequest;
    case "read":
      return { ios: "eye", android: "visibility" };
    case "edit":
      return { ios: "square.and.pencil", android: "edit" };
    case "command":
      return { ios: "terminal", android: "terminal" };
    case "device":
      return { ios: "iphone", android: "smartphone" };
    case "browser":
    case "search":
      return { ios: "globe", android: "public" };
    case "code-search":
      return "magnifyingglass";
    case "agent":
      return "robot";
    case "other":
      return { ios: "wrench", android: "build" };
    case "mixed":
      return { ios: "hammer", android: "construction" };
  }
}

export function workShimmerIcon(kind: ToolIconKind): AppSymbolName | "t3-code" {
  return kind === "solus" ? "t3-code" : workToolSymbol(kind);
}

export function WorkToolIcon(props: {
  readonly kind: ToolIconKind;
  readonly color: ColorValue;
  readonly colorClassName?: string | undefined;
}) {
  if (props.kind === "solus") {
    return (
      <Image
        source={require("../../../../assets/solus-mark.png")}
        accessibilityLabel="Solus"
        style={{ width: 14, height: 14 }}
      />
    );
  }
  return (
    <SymbolView
      name={workToolSymbol(props.kind)}
      size={14}
      weight="medium"
      {...(props.colorClassName
        ? { tintColorClassName: props.colorClassName }
        : { tintColor: props.color })}
      type="monochrome"
    />
  );
}
