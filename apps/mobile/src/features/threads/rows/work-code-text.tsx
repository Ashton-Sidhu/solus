import {
  commandHighlightLanguage,
  withVisibleControlCharacters,
} from "@solus-mobile/lib/client/work-log/commandLabel";
import { useMemo } from "react";
import { Text as RNText } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { highlightCommand, type HighlightedLines } from "../../../lib/highlights";
import { useMarkdownCodeHighlight } from "../markdownCodeHighlightState";

function HighlightedCodeText(props: {
  readonly code: string;
  readonly lines: HighlightedLines | null;
}) {
  let offset = 0;
  const highlighted = props.lines?.flatMap((line, lineIndex) => {
    const separator = lineIndex > 0 ? "\n" : "";
    offset += separator.length;
    return [
      separator,
      ...line.map((token) => {
        const start = offset;
        offset += token.content.length;
        return (
          <RNText key={start} style={token.color ? { color: token.color } : undefined}>
            {token.content}
          </RNText>
        );
      }),
    ];
  });
  return (
    <Text selectable className="font-mono text-2xs leading-normal text-foreground">
      {highlighted ?? props.code}
    </Text>
  );
}

export function WorkJsonText(props: {
  readonly code: string;
  readonly theme: "light" | "dark";
}) {
  const lines = useMarkdownCodeHighlight({
    code: props.code,
    language: "json",
    theme: props.theme,
    enabled: true,
  });
  return <HighlightedCodeText code={props.code} lines={lines} />;
}

export function WorkCommandText(props: {
  readonly command: string;
  readonly theme: "light" | "dark";
}) {
  const code = withVisibleControlCharacters(props.command.trim());
  const lines = useMemo(
    () => highlightCommand(code, commandHighlightLanguage(code), props.theme),
    [code, props.theme],
  );
  return <HighlightedCodeText code={code} lines={lines} />;
}
