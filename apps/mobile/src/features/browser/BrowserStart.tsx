import { useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import type { BrowserStartSection } from "@solus/client-core/browser-start";
import { useListened } from "@solus-mobile/app/app-context";
import { solus } from "../../runtime";
import { AppText } from "../../components/ui/AppText";

interface StartProps {
  hostId: string;
  sessionId: string;
  temporary: boolean;
  onOpen: (url: string) => void;
}

export function BrowserStart({ hostId, sessionId, temporary, onOpen }: StartProps) {
  const loaded = useListened(solus.browser.changes, () => solus.browser.loadedOf(hostId));
  const error = useListened(solus.browser.changes, () => solus.browser.errorOf(hostId));
  const projectId = useListened(solus.threads.changes, () =>
    solus.threads.thread(hostId, sessionId)?.record.projectId ?? undefined,
  );
  if (error) {
    return (
      <Pressable accessibilityRole="button" className="p-6" onPress={() => void solus.browser.load(hostId)}>
        <AppText>{error} Try again</AppText>
      </Pressable>
    );
  }
  if (!loaded || temporary) {
    return <AppText className="p-6 text-center text-muted">{temporary ? "Search or enter a URL to open a private tab." : "Loading tabs…"}</AppText>;
  }
  return <StartLinks key={projectId} hostId={hostId} projectId={projectId} onOpen={onOpen} />;
}

function StartLinks({ hostId, projectId, onOpen }: {
  hostId: string;
  projectId?: string;
  onOpen: (url: string) => void;
}) {
  const revision = useListened(solus.browser.changes, () => solus.browser.libraryRevision(hostId));
  const [sections, setSections] = useState<BrowserStartSection[]>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    setFailed(false);
    void solus.browser.startPage(hostId, projectId).then(
      (result) => { if (current) setSections(result); },
      () => { if (current) setFailed(true); },
    );
    return () => { current = false; };
  }, [hostId, projectId, revision, retry]);

  if (failed) {
    return (
      <Pressable accessibilityRole="button" className="p-6" onPress={() => setRetry((value) => value + 1)}>
        <AppText>Could not load links. Try again</AppText>
      </Pressable>
    );
  }
  if (!sections?.length) {
    return <AppText className="p-6 text-center text-muted">{sections ? "Favorites, project bookmarks and recent pages appear here." : "Loading links…"}</AppText>;
  }
  return (
    <ScrollView className="flex-1" keyboardShouldPersistTaps="handled">
      {sections.map((section) => (
        <View key={section.title} className="px-5 pt-5 pb-2">
          <AppText accessibilityRole="header" className="mb-2 font-medium">{section.title}</AppText>
          {section.items.map((item) => (
            <Pressable key={item.url} accessibilityRole="link" className="min-h-11 justify-center py-2 active:opacity-60" onPress={() => onOpen(item.url)}>
              <AppText numberOfLines={1}>{item.title || item.url}</AppText>
              {item.title && item.title !== item.url ? <AppText className="text-muted text-sm" numberOfLines={1}>{item.url}</AppText> : null}
            </Pressable>
          ))}
        </View>
      ))}
    </ScrollView>
  );
}
