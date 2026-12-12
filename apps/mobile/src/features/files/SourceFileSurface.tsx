import type { SourceRange } from "@solus/client-core/source-excerpt";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { T, useGT } from "gt-react-native";
import { settle } from "@solus-mobile/lib/settle";
import type { ComponentType } from "react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  Text as NativeText,
  useWindowDimensions,
  View,
} from "react-native";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { WebView } from "react-native-webview";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText as Text } from "../../components/ui/AppText";
import { LoadingStrip } from "../../components/ui/LoadingStrip";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import {
  type NativeReviewDiffViewProps,
  resolveNativeReviewDiffView,
} from "../diffs/nativeReviewDiffSurface";
import { createNativeReviewDiffTheme } from "../review/nativeReviewDiffAdapter";
import { renderVisibleWhitespace } from "../review/reviewDiffRendering";
import type { HighlightedLines, HighlightedToken } from "../../lib/highlights";
import { cn } from "../../lib/cn";
import type { ResolvedMobileCodeSurface } from "../../lib/appearancePreferences";
import { useAppearanceCodeSurface } from "../settings/appearance/useAppearanceCodeSurface";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import {
  buildNativeSourceTokens,
  NATIVE_SOURCE_CONTENT_WIDTH,
  nativeSourceRowId,
} from "./nativeSourceFileAdapter";
import { SourceText } from "@t3tools/mobile-source-text";

import {
  boundedSelectableSourceTokens,
  prepareSourceFileDocument,
  selectableSourceHtml,
} from "./source-file-document";
import { useSourceHighlight } from "./sourceHighlightingState";

interface SourceFileSurfaceProps {
  readonly contents: string;
  readonly path: string;
  readonly embedded?: boolean;
  readonly initialLine?: number | null;
  readonly headerInsetTop?: number;
  readonly selectable?: boolean;
  readonly range?: SourceRange | null;
  readonly onPressLine?: (line: number) => void;
  readonly onLongPressLine?: (line: number) => void;
  readonly onRefresh?: () => Promise<void> | void;
}

type SourceHighlightStatus = ReturnType<typeof useSourceHighlight>["status"];

const NO_NATIVE_TOKENS_JSON = JSON.stringify(buildNativeSourceTokens(null));
const nativeTokensJsonByLines = new WeakMap<HighlightedLines, string>();

function nativeSourceTokensJson(tokens: HighlightedLines | null): string {
  if (tokens === null) return NO_NATIVE_TOKENS_JSON;
  let json = nativeTokensJsonByLines.get(tokens);
  if (json === undefined) {
    json = JSON.stringify(buildNativeSourceTokens(tokens));
    nativeTokensJsonByLines.set(tokens, json);
  }
  return json;
}

const HighlightedSourceLine = function HighlightedSourceLine(props: {
  readonly codeSurface: ResolvedMobileCodeSurface;
  readonly index: number;
  readonly line: string;
  readonly tokens: ReadonlyArray<HighlightedToken> | null;
  readonly highlighted: boolean;
  readonly wordBreak: boolean;
  readonly onPress?: () => void;
  readonly onLongPress?: () => void;
}) {
  const gt = useGT();
  const selectable = !props.onLongPress && !props.onPress;
  const row = (
    <View
      className={cn("flex-row", props.highlighted && "bg-primary/10")}
      style={{ minHeight: props.codeSurface.rowHeight }}
    >
      <NativeText
        className="select-none pr-3 text-right font-mono text-foreground-tertiary"
        style={{
          width: props.codeSurface.gutterWidth,
          fontSize: props.codeSurface.lineNumberFontSize,
          lineHeight: props.codeSurface.rowHeight,
        }}
      >
        {props.index + 1}
      </NativeText>
      <NativeText
        selectable={selectable}
        selectionColorClassName={Platform.OS === "android" ? "accent-focus/32" : undefined}
        numberOfLines={props.wordBreak ? undefined : 1}
        className="flex-1 font-mono font-normal text-foreground"
        style={{
          fontSize: props.codeSurface.fontSize,
          lineHeight: props.codeSurface.rowHeight,
          minWidth: props.wordBreak ? undefined : 320,
        }}
      >
        {props.tokens && props.tokens.length > 0
          ? (() => {
              let offset = 0;
              return props.tokens.map((token) => {
                const start = offset;
                offset += token.content.length;

                const fontWeight =
                  token.fontStyle !== null && (token.fontStyle & 2) === 2
                    ? ("700" as const)
                    : ("400" as const);
                const fontStyle =
                  token.fontStyle !== null && (token.fontStyle & 1) === 1
                    ? ("italic" as const)
                    : ("normal" as const);

                return (
                  <NativeText
                    key={`${start}:${token.content.length}:${token.color ?? ""}`}
                    selectable={selectable}
                    selectionColorClassName={
                      Platform.OS === "android" ? "accent-focus/32" : undefined
                    }
                    style={{
                      color: token.color ?? undefined,
                      fontWeight,
                      fontStyle,
                    }}
                  >
                    {token.content.length > 0 ? renderVisibleWhitespace(token.content) : " "}
                  </NativeText>
                );
              });
            })()
          : renderVisibleWhitespace(props.line || " ")}
      </NativeText>
    </View>
  );
  const onLongPress = props.onLongPress;
  return onLongPress || props.onPress ? (
    <Pressable
      onPress={props.onPress}
      accessibilityRole={props.onPress ? "button" : undefined}
      accessibilityState={{ selected: props.highlighted }}
      onLongPress={onLongPress}
      accessibilityActions={onLongPress ? [{ name: "longpress", label: gt("Select text") }] : undefined}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "longpress") onLongPress?.();
      }}
    >
      {row}
    </Pressable>
  ) : (
    row
  );
};

function useSourceFileModel(props: SourceFileSurfaceProps) {
  const { themeAppearance: theme } = useAppearancePreferences();
  const document = prepareSourceFileDocument(props.contents);
  const { contents: normalizedContents, lines, rowsJson } = document;
  const targetIndex =
    props.initialLine !== null && props.initialLine !== undefined && props.initialLine > 0
      ? Math.min(Math.floor(props.initialLine) - 1, Math.max(0, lines.length - 1))
      : null;
  const { status, tokens } = useSourceHighlight({
    path: props.path,
    contents: normalizedContents,
    theme,
  });

  return { normalizedContents, lines, rowsJson, status, targetIndex, theme, tokens };
}

function SourceHighlightStatusView(props: { readonly status: SourceHighlightStatus }) {
  if (props.status === "highlighting") {
    return <LoadingStrip />;
  }
  if (props.status === "error") {
    return (
      <View className="border-b border-border bg-card px-4 py-2">
        <Text className="text-2xs font-t3-medium uppercase text-foreground-muted">
          <T>Plain text</T>
        </Text>
      </View>
    );
  }
  return null;
}

function useSourceFileRefresh(onRefresh: SourceFileSurfaceProps["onRefresh"]) {
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);
  const handlePullToRefresh = async () => {
    if (!onRefresh) {
      return;
    }
    setIsPullRefreshing(true);
    await settle(async () => onRefresh());
    setIsPullRefreshing(false);
  };
  return { isPullRefreshing, handlePullToRefresh };
}

function NativeSourceFileSurface(
  props: SourceFileSurfaceProps & {
    readonly NativeView: ComponentType<NativeReviewDiffViewProps>;
  },
) {
  const { NativeView, onLongPressLine, onRefresh } = props;
  const insets = useSafeAreaInsets();
  const columnMetrics = useNativeColumnLayoutMetrics();
  const safeArea = columnMetrics?.safeArea ?? insets;
  const { codeSurface, codeWordBreak, nativeSourceStyle } = useAppearanceCodeSurface();
  const { themeAppearance, themeId } = useAppearancePreferences();
  const appTheme = useUniwindTheme();
  const { width: viewportWidth } = useWindowDimensions();
  const { rowsJson, status, targetIndex, tokens } = useSourceFileModel(props);
  const { isPullRefreshing, handlePullToRefresh } = useSourceFileRefresh(onRefresh);
  const tokensJson = nativeSourceTokensJson(tokens);
  const start = props.range?.startLine;
  const end = props.range?.endLine;
  const selectedRowIdsJson = useMemo(
    () => JSON.stringify(start && end
      ? Array.from({ length: end - start + 1 }, (_, index) => nativeSourceRowId(start - 1 + index))
      : targetIndex === null ? [] : [nativeSourceRowId(targetIndex)]),
    [start, end, targetIndex],
  );
  const themeJson = useMemo(
    () => JSON.stringify(createNativeReviewDiffTheme(themeAppearance, themeId, appTheme)),
    [themeAppearance, themeId, appTheme],
  );
  const styleJson = useMemo(() => JSON.stringify(nativeSourceStyle), [nativeSourceStyle]);
  const contentWidth = codeWordBreak
    ? Math.max(240, viewportWidth - codeSurface.gutterWidth - 24)
    : NATIVE_SOURCE_CONTENT_WIDTH;

  return (
    <View className="relative flex-1 bg-sheet">
      <SourceHighlightStatusView status={status} />
      <NativeView
        collapsable={false}
        testID="source-native-code-view"
        style={{ flex: 1 }}
        appearanceScheme={themeAppearance}
        contentResetKey={props.path}
        contentWidth={contentWidth}
        contentInsetTop={props.embedded ? 0 : (props.headerInsetTop ?? safeArea.top)}
        contentInsetBottom={props.embedded ? 0 : safeArea.bottom + 8}
        initialRowIndex={targetIndex ?? -1}
        rowHeight={nativeSourceStyle.rowHeight ?? codeSurface.rowHeight}
        rowsJson={rowsJson}
        selectedRowIdsJson={selectedRowIdsJson}
        styleJson={styleJson}
        themeJson={themeJson}
        tokensJson={tokensJson}
        onPressLine={({ nativeEvent }) => {
          if (nativeEvent.newLineNumber === undefined) return;
          if (nativeEvent.gesture === "longPress") onLongPressLine?.(nativeEvent.newLineNumber);
          else props.onPressLine?.(nativeEvent.newLineNumber);
        }}
        {...(onRefresh
          ? {
              refreshing: isPullRefreshing,
              onPullToRefresh: () => void handlePullToRefresh(),
            }
          : {})}
      />
    </View>
  );
}

function JavaScriptSourceFileSurface(props: SourceFileSurfaceProps) {
  const usesAutomaticInsets = Platform.OS === "ios" && !props.embedded;
  const appTheme = useUniwindTheme();
  const foreground = appTheme["--color-foreground"];
  const { codeSurface, codeWordBreak, monoFontFamily } = useAppearanceCodeSurface();
  const { normalizedContents, lines, status, targetIndex, tokens } = useSourceFileModel(props);
  const selectableTokens = props.selectable ? boundedSelectableSourceTokens(tokens) : null;
  const listRef = useRef<LegendListRef>(null);
  const { isPullRefreshing, handlePullToRefresh } = useSourceFileRefresh(props.onRefresh);
  const refreshControl = props.onRefresh ? (
    <RefreshControl refreshing={isPullRefreshing} onRefresh={() => void handlePullToRefresh()} />
  ) : undefined;

  const usesLineList = !props.selectable;
  const usesWebSelection = props.selectable === true && Platform.OS === "android";
  const usesTextSelection = props.selectable === true && !usesWebSelection;

  useLayoutEffect(() => {
    if (targetIndex === null || !usesLineList) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      void listRef.current?.scrollToIndex({
        index: targetIndex,
        animated: false,
        viewPosition: 0.3,
      });
    });
    return () => cancelAnimationFrame(frame);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Opening another file at the same line index, or leaving selection mode, scrolls the remounted list to it.
  }, [props.path, targetIndex, usesLineList]);

  const { onLongPressLine, onPressLine, range } = props;
  const renderLine = ({ item, index }: { item: string; index: number }) => (
    <HighlightedSourceLine
      codeSurface={codeSurface}
      index={index}
      line={item}
      tokens={tokens?.[index] ?? null}
      highlighted={range ? index + 1 >= range.startLine && index + 1 <= range.endLine : index === targetIndex}
      onPress={onPressLine ? () => onPressLine(index + 1) : undefined}
      wordBreak={codeWordBreak}
      onLongPress={onLongPressLine ? () => onLongPressLine(index + 1) : undefined}
    />
  );

  const selectableBlock = usesTextSelection ? (
    <SourceText
      selectable
      style={{
        color: foreground,
        fontFamily: monoFontFamily,
        fontSize: codeSurface.fontSize,
        lineHeight: codeSurface.rowHeight,
      }}
    >
      {selectableTokens
        ? lines.map(
            (
              line,
              index,
            ) => /* oxlint-disable react/no-array-index-key -- Source lines and highlight tokens are stateless positions within the loaded file. */ {
                const lineTokens = selectableTokens[index] ?? null;
                const body =
                  lineTokens && lineTokens.length > 0
                    ? lineTokens.map((token, tokenIndex) => (
                        <SourceText
                          key={`${index}:${tokenIndex}`}
                          style={{
                            color: token.color ?? foreground,
                            fontWeight:
                              token.fontStyle !== null && (token.fontStyle & 2) === 2
                                ? "700"
                                : "400",
                            fontStyle:
                              token.fontStyle !== null && (token.fontStyle & 1) === 1
                                ? "italic"
                                : "normal",
                          }}
                        >
                          {token.content}
                        </SourceText>
                      ))
                    : line;
                return (
                  <SourceText key={index}>
                    {body}
                    {index < lines.length - 1 ? "\n" : ""}
                  </SourceText>
                );
              } /* oxlint-enable react/no-array-index-key */,
          )
        : normalizedContents}
    </SourceText>
  ) : null;

  const webSelection = usesWebSelection ? (
    <WebView
      source={{
        html: selectableSourceHtml(normalizedContents, {
          foreground,
          selection: appTheme["--color-focus"],
          fontSize: codeSurface.fontSize,
          rowHeight: codeSurface.rowHeight,
          wordBreak: codeWordBreak,
        }),
      }}
      originWhitelist={["*"]}
      injectedJavaScript={`addEventListener("copy",(event)=>{event.clipboardData.setData("text/plain",getSelection().toString());event.preventDefault();});${
        targetIndex === null
          ? ""
          : `const line=document.getElementById("L${targetIndex + 1}");const reveal=()=>line?.scrollIntoView({block:"center"});reveal();addEventListener("resize",reveal,{once:true});`
      }true;`}
      domStorageEnabled={false}
      cacheEnabled={false}
      setSupportMultipleWindows={false}
      onShouldStartLoadWithRequest={(request) => request.url === "about:blank"}
      style={{ flex: 1, backgroundColor: "transparent" }}
    />
  ) : null;

  const list = (
    <LegendList
      ref={listRef}
      renderScrollComponent={props.embedded ? undefined : NativeScrollView}
      contentInsetAdjustmentBehavior={usesAutomaticInsets ? "automatic" : "never"}
      automaticallyAdjustsScrollIndicatorInsets={usesAutomaticInsets}
      refreshControl={refreshControl}
      data={lines}
      keyExtractor={(_line, index) => String(index)}
      extraData={{ tokens, targetIndex, codeSurface, codeWordBreak, onLongPressLine, onPressLine, range }}
      estimatedItemSize={codeSurface.rowHeight}
      getFixedItemSize={codeWordBreak ? undefined : () => codeSurface.rowHeight}
      drawDistance={codeSurface.rowHeight * 40}
      recycleItems
      contentContainerStyle={{
        minWidth: codeWordBreak ? undefined : "100%",
        paddingBottom: codeSurface.rowHeight,
        paddingTop: 8,
      }}
      renderItem={renderLine}
    />
  );

  const padded = (
    <ScrollView
      refreshControl={refreshControl}
      className="flex-1"
      contentInsetAdjustmentBehavior={usesAutomaticInsets ? "automatic" : "never"}
      automaticallyAdjustsScrollIndicatorInsets={usesAutomaticInsets}
      contentContainerStyle={{
        paddingBottom: codeSurface.rowHeight,
        paddingHorizontal: 12,
        paddingTop: 8,
      }}
    >
      {selectableBlock}
    </ScrollView>
  );

  return (
    <View className="relative flex-1 bg-sheet">
      {usesWebSelection ? null : <SourceHighlightStatusView status={status} />}
      {usesLineList ? (
        codeWordBreak ? (
          list
        ) : (
          <ScrollView horizontal bounces={false} className="flex-1">
            {list}
          </ScrollView>
        )
      ) : usesWebSelection ? (
        webSelection
      ) : codeWordBreak ? (
        padded
      ) : (
        <ScrollView horizontal bounces={false} className="flex-1">
          {padded}
        </ScrollView>
      )}
    </View>
  );
}

export function SourceFileSurface(props: SourceFileSurfaceProps) {
  const NativeView = resolveNativeReviewDiffView();
  const { codeWordBreak } = useAppearanceCodeSurface();
  const surface =
    NativeView && !codeWordBreak && !props.selectable ? (
      <NativeSourceFileSurface {...props} NativeView={NativeView} />
    ) : (
      <JavaScriptSourceFileSurface {...props} />
    );
  return surface;
}
