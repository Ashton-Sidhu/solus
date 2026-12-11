import { useEffect, useState } from "react";
import { Alert, View } from "react-native";
import type { StaticScreenProps } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { skillReaderNotice, skillSourceSite } from "@solus/client-core/skill-reader-notice";
import type { SkillPreviewResult } from "@solus/contracts/skill-types";
import type { RemoteSkill } from "@solus/contracts/types";
import { AppText } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ScreenScrollView } from "../../../components/ui/ScreenScrollView";
import { useMarkdownPreviewStyles } from "../../files/FileMarkdownPreview";
import { SettingsScreen } from "../components/SettingsScreen";
import { tryOpenExternalUrl, tryOpenWebLink } from "../../../lib/openExternalUrl";
import { SelectableMarkdownText } from "../../../native/SelectableMarkdownText";
import { useAgentProfile } from "./use-agent-profile";

const SKELETON_WIDTHS = ["w-2/5", "w-full", "w-11/12", "w-3/5", "w-1/3", "w-full", "w-4/5"];

export function SkillScreen({
  route,
}: StaticScreenProps<{ readonly hostId: string; readonly skill: RemoteSkill }>) {
  const { hostId, skill } = route.params;
  const profile = useAgentProfile(hostId);
  const insets = useSafeAreaInsets();
  const markdownStyles = useMarkdownPreviewStyles();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<SkillPreviewResult | null>(null);
  const toolHostId = profile.toolHost?.hostId ?? null;
  const isInProfile = profile.hasSkill(skill);
  const site = skillSourceSite(skill);

  useEffect(() => {
    if (!toolHostId || !profile.canPreviewSkills) return;
    let isCurrent = true;
    setResult(null);
    profile.previewSkill(skill).then(
      (next) => isCurrent && setResult(next),
      () => isCurrent && setResult({ ok: false, reason: "unreachable" }),
    );
    return () => {
      isCurrent = false;
    };
  }, [skill, toolHostId, profile.canPreviewSkills, attempt]);

  const notice = toolHostId && profile.canPreviewSkills !== null
    ? skillReaderNotice(skill, result && !result.ok ? result.reason : null, {
        hostLabel: profile.toolHost?.label ?? "this environment",
        canPreview: profile.canPreviewSkills,
        tokenAllowed: false,
        verb: "add",
      })
    : null;

  const openLink = (href: string) => {
    if (!result?.ok) return;
    try {
      void tryOpenWebLink(new URL(href, result.preview.baseUrl ?? skill.url).href, "markdown-link");
    } catch {
      Alert.alert("Could not open the link", href);
    }
  };

  return (
    <SettingsScreen
      title="Skill"
      actions={[
        {
          accessibilityLabel: `Open ${skill.name} on ${site}`,
          icon: "arrow.up.right",
          onPress: () => void tryOpenExternalUrl(skill.url),
        },
      ]}
    >
      <ScreenScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 px-5 pt-4 pb-8"
      >
        <View className="gap-1.5">
          <AppText accessibilityRole="header" className="font-t3-bold text-[26px] leading-8 text-foreground">
            {skill.name}
          </AppText>
          <AppText textRole="footnote" className="text-foreground-muted">
            {skill.repo}
            {skill.installs ? ` · ${skill.installs} installs` : ""}
          </AppText>
          {result?.ok && result.preview.compatibility ? (
            <AppText textRole="footnote" className="text-foreground">
              Requires {result.preview.compatibility}
            </AppText>
          ) : null}
        </View>
        {!toolHostId ? (
          <AppText className="text-foreground-muted">Connect an environment to read this skill.</AppText>
        ) : notice ? (
          <View className="gap-4">
            <AppText className="text-foreground-muted">{notice.text}</AppText>
            {notice.action === "retry" ? (
              <Button label="Try again" onPress={() => setAttempt((current) => current + 1)} />
            ) : (
              <Button label={`Open on ${site}`} onPress={() => void tryOpenExternalUrl(skill.url)} />
            )}
          </View>
        ) : result?.ok ? (
          <SelectableMarkdownText
            markdown={result.preview.markdown}
            textStyle={markdownStyles.nativeTextStyle}
            onLinkPress={openLink}
            renderImage={(image) => (
              <AppText accessibilityRole="link" className="text-primary-text" onPress={() => openLink(image.href)}>
                {image.alt || "Open the image"}
              </AppText>
            )}
          />
        ) : (
          <View className="gap-4" accessibilityLabel={`Loading ${skill.name}`}>
            {SKELETON_WIDTHS.map((width, index) => (
              <View key={index} className={`h-3 rounded-md bg-subtle ${width}`} />
            ))}
          </View>
        )}
      </ScreenScrollView>
      <View className="px-5 pt-3" style={{ paddingBottom: Math.max(insets.bottom, 16) }}>
        <Button
          fullWidth
          tone="primary"
          icon={isInProfile ? "checkmark" : undefined}
          label={isInProfile ? "In your profile" : "Add to profile"}
          disabled={isInProfile}
          onPress={() => {
            if (profile.addSkill(skill) === "invalid") Alert.alert("Could not add skill", skill.name);
          }}
        />
      </View>
    </SettingsScreen>
  );
}
