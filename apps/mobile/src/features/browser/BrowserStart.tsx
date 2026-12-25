import { useEffect, useState } from "react";
import { Image, Pressable, ScrollView, View } from "react-native";
import type { Icon } from "@tabler/icons-react-native/types";
import IconBrandAppleFilled from "@tabler/icons-react-native/IconBrandAppleFilled";
import IconBrandGithubFilled from "@tabler/icons-react-native/IconBrandGithubFilled";
import IconBrandGoogleFilled from "@tabler/icons-react-native/IconBrandGoogleFilled";
import IconBrandGitlab from "@tabler/icons-react-native/IconBrandGitlab";
import IconBrandNpm from "@tabler/icons-react-native/IconBrandNpm";
import IconBrandStackoverflow from "@tabler/icons-react-native/IconBrandStackoverflow";
import IconBrandFigma from "@tabler/icons-react-native/IconBrandFigma";
import IconBrandVercelFilled from "@tabler/icons-react-native/IconBrandVercelFilled";
import IconBrandOpenai from "@tabler/icons-react-native/IconBrandOpenai";
import IconBrandSlack from "@tabler/icons-react-native/IconBrandSlack";
import IconBrandYoutubeFilled from "@tabler/icons-react-native/IconBrandYoutubeFilled";
import { browserStartCard, type BrowserSiteLogo, type BrowserStartSection } from "@solus/client-core/browser-start";
import { useListened } from "@solus-mobile/app/app-context";
import { solus } from "../../runtime";
import { AppText } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

const siteLogos = {
  apple: IconBrandAppleFilled,
  github: IconBrandGithubFilled,
  google: IconBrandGoogleFilled,
  gitlab: IconBrandGitlab,
  npm: IconBrandNpm,
  stackoverflow: IconBrandStackoverflow,
  figma: IconBrandFigma,
  vercel: IconBrandVercelFilled,
  openai: IconBrandOpenai,
  slack: IconBrandSlack,
  youtube: IconBrandYoutubeFilled,
} satisfies Record<BrowserSiteLogo, Icon>;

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
  const { themeVariables } = useAppearancePreferences();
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
          <View className="flex-row flex-wrap gap-2.5">
            {section.items.map((item) => {
              const card = browserStartCard(item);
              const Logo = card.logo && siteLogos[card.logo];
              return (
                <Pressable
                  key={item.url}
                  accessibilityRole="link"
                  accessibilityLabel={card.title}
                  accessibilityHint={item.url}
                  className="min-h-16 min-w-52 max-w-full grow basis-[47%] flex-row items-center gap-3 rounded-xl border border-border-subtle bg-grouped-card px-3 py-2.5 active:bg-subtle"
                  onPress={() => onOpen(item.url)}
                >
                  <View className="size-9 items-center justify-center rounded-[10px] bg-subtle">
                    {item.favicon ? (
                      <Image source={{ uri: item.favicon }} className="size-[22px]" />
                    ) : Logo ? (
                      <Logo size={22} color={themeVariables["--color-foreground"]} />
                    ) : (
                      <AppText className="font-semibold">{card.initial}</AppText>
                    )}
                  </View>
                  <View className="min-w-0 flex-1 gap-0.5">
                    <AppText className="font-medium" numberOfLines={1}>{card.title}</AppText>
                    {card.detail ? <AppText className="text-sm text-foreground-muted" numberOfLines={1}>{card.detail}</AppText> : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
    </ScrollView>
  );
}
