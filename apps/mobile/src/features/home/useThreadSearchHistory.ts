import { useAtomValue } from "@effect/atom-react";
import { rememberSearchQuery } from "@t3tools/client-runtime/search-query-history";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import type { AppBarMenu } from "../../components/ui/AppBar.types";
import { appAtomRegistry } from "../../state/atom-registry";
import { fileAccountScope } from "../../state/mobile-host";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";

export function useThreadSearchHistory(onRecall: (query: string) => void, onClear?: () => void) {
  const gt = useGT();
  const { key: scope } = useAtomValue(fileAccountScope);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const queries = AsyncResult.isSuccess(preferences)
    ? (preferences.value.threadSearchHistory?.[scope] ?? [])
    : [];
  const save = useAtomCommand(saveMobilePreferences);
  const updateHistory = (update: (queries: readonly string[]) => readonly string[]) => {
    if (!scope || scope !== appAtomRegistry.get(fileAccountScope).key) return;
    void save({
      transform: (current) =>
        scope === appAtomRegistry.get(fileAccountScope).key
          ? {
              threadSearchHistory: {
                ...current.threadSearchHistory,
                [scope]: update(current.threadSearchHistory?.[scope] ?? []),
              },
            }
          : {},
    });
  };
  const remember = (query: string) => {
    if (query.trim().length > 0) updateHistory((history) => rememberSearchQuery(history, query));
  };
  const menu: AppBarMenu | null =
    queries.length === 0
      ? null
      : {
          title: gt("Recent searches"),
          icon: "clock",
          items: [
            ...queries.map((query) => ({
              id: `search:${query}`,
              title: query,
              onPress: () => {
                if (scope === appAtomRegistry.get(fileAccountScope).key) onRecall(query);
              },
            })),
            {
              id: "clear-search-history",
              title: gt("Clear search history"),
              onPress: () => {
                if (scope !== appAtomRegistry.get(fileAccountScope).key) return;
                onClear?.();
                updateHistory(() => []);
              },
            },
          ],
        };
  return { remember, menu };
}
