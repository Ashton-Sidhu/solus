import { prLinkInput, unlinkedPullRequests } from "@solus/client-core/session-pr-picker";
import { isSolusApiId } from "@solus/contracts/uplink";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import type { SessionRow } from "@solus-mobile/features/sessions/session-row";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, ScrollView, type TextInputInstance, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SearchField } from "../../components/ui/SearchField";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { solus } from "../../runtime";
import { useDebouncedValue } from "../files/useDebouncedValue";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";

export function SessionPrPicker({ row, onClose }: { row: SessionRow; onClose: () => void }) {
  const gt = useGT();
  const messages = useMessages();
  const inputRef = useRef<TextInputInstance>(null);
  const [text, setText] = useState("");
  const [linkingUrl, setLinkingUrl] = useState<string | null>(null);
  const repository = row.record.projectRemote;
  const projectPath = repository || row.placement.folderPath;
  const input = prLinkInput(text, repository, row.pullRequests);
  const query = input.kind === "search" ? input.query : null;
  const debounced = useDebouncedValue(query, 300);
  const canSearch = projectPath && projectPath !== "~" && !isSolusApiId(row.hostId);
  const choices = solus.pullRequests.linkChoices;
  const list = useHostQuery(
    choices,
    canSearch && query !== null && (!query || query === debounced)
      ? choices.key(row.hostId, { projectPath, query })
      : null,
  );
  const results = unlinkedPullRequests(list.data?.items ?? [], row.pullRequests);

  async function pick(url: string) {
    if (linkingUrl) return;
    setLinkingUrl(url);
    try {
      await solus.threadList.linkPullRequest(row.hostId, row.sessionId, url);
      onClose();
    } catch (error) {
      setLinkingUrl(null);
      Dialog.alert(
        gt("Couldn't link this pull request"),
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  const hint = () => {
    if (input.kind === "linked") return gt("This pull request is already linked.");
    if (input.kind === "invalid" || !canSearch) return gt("Paste the full URL of a GitHub pull request.");
    if ((query && query !== debounced) || list.isPending) return gt("Searching…");
    if (list.error) return list.error.message;
    return query ? gt("No pull requests match") : gt("No open pull requests to link");
  };

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader title={gt("Link a pull request")} onCancel={onClose} />
      <ScreenContent>
        <View className="flex-1 bg-screen">
          <View className="flex-row px-4 py-3">
            <SearchField
              inputRef={inputRef}
              accessibilityLabel={gt("Search pull requests")}
              clearAccessibilityLabel={gt("Clear search")}
              placeholder={gt("Search PRs, enter #123 or paste a URL")}
              value={text}
              onChangeText={setText}
              onSubmit={input.kind === "direct" ? () => void pick(input.url) : undefined}
            />
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets
            contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}
          >
            {input.kind === "direct" ? (
              <Pressable
                accessibilityRole="button"
                disabled={!!linkingUrl}
                onPress={() => void pick(input.url)}
                className="flex-row items-center gap-3 rounded-xl px-2 py-3 active:bg-row-hover"
              >
                <Text className="flex-1 text-base text-foreground" numberOfLines={2}>
                  {input.label}
                </Text>
                <Text className="text-base text-foreground-muted">
                  {linkingUrl ? gt("Linking…") : gt("Link")}
                </Text>
              </Pressable>
            ) : results.length ? (
              results.map((pr) => {
                const status = pullRequestStatus({ state: pr.state, isDraft: pr.draft }, messages);
                return (
                  <Pressable
                    key={pr.url}
                    accessibilityRole="button"
                    disabled={!!linkingUrl}
                    onPress={() => void pick(pr.url)}
                    className="flex-row items-center gap-3 rounded-xl px-2 py-3 active:bg-row-hover"
                  >
                    <SymbolView name={status.icon} size={18} tintColorClassName={status.tint} />
                    <Text className="flex-1 text-base text-foreground" numberOfLines={2}>
                      {pr.title}
                    </Text>
                    <Text className="text-sm text-foreground-muted">
                      {linkingUrl === pr.url ? gt("Linking…") : `#${pr.number}`}
                    </Text>
                  </Pressable>
                );
              })
            ) : (
              <Text className="px-2 py-3 text-center text-sm text-foreground-muted">{hint()}</Text>
            )}
          </ScrollView>
        </View>
      </ScreenContent>
    </View>
  );
}
