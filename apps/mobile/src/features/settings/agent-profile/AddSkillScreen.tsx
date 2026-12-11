import { useEffect, useRef, useState } from "react";
import { Alert, type TextInputInstance, View } from "react-native";
import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { skillProgressLabel } from "@solus/client-core/skill-progress";
import { skillOwner } from "@solus/client-core/skill-reader-notice";
import { parseSkillSource, type SkillProgressEvent } from "@solus/contracts/skill-types";
import type { RemoteSkill } from "@solus/contracts/types";
import { errorMessage } from "@solus-mobile/features/settings/integrations";
import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText } from "../../../components/ui/AppText";
import { EmptyState } from "../../../components/ui/EmptyState";
import { IconButton } from "../../../components/ui/IconButton";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { RowPressable } from "../../../components/ui/RowPressable";
import { SearchField } from "../../../components/ui/SearchField";
import { SettingsSection } from "../components/SettingsSection";
import { SettingsPage } from "../SettingsPages";
import { useAgentProfile } from "./use-agent-profile";

type SkillList =
  | { readonly kind: "loading"; readonly progress: SkillProgressEvent | null }
  | { readonly kind: "ready"; readonly skills: readonly RemoteSkill[] }
  | { readonly kind: "failed"; readonly message: string };

export function AddSkillScreen({ route }: StaticScreenProps<{ readonly hostId: string }>) {
  const profile = useAgentProfile(route.params.hostId);
  const navigation = useNavigation();
  const fieldRef = useRef<TextInputInstance | null>(null);
  const request = useRef(0);
  const [query, setQuery] = useState("");
  const [popular, setPopular] = useState<SkillList>({ kind: "loading", progress: null });
  const [found, setFound] = useState<SkillList>({ kind: "loading", progress: null });
  const text = query.trim();
  const hostId = profile.toolHost?.hostId ?? null;

  useEffect(() => {
    if (!hostId || profile.canPreviewSkills === null) return;
    if (!profile.canPreviewSkills) {
      setPopular({ kind: "ready", skills: [] });
      return;
    }
    let isCurrent = true;
    setPopular({ kind: "loading", progress: null });
    profile.popularSkills().then(
      (skills) => isCurrent && setPopular({ kind: "ready", skills }),
      () => isCurrent && setPopular({ kind: "ready", skills: [] }),
    );
    return () => {
      isCurrent = false;
    };
  }, [hostId, profile.canPreviewSkills]);

  async function search() {
    const id = ++request.current;
    setFound({ kind: "loading", progress: null });
    try {
      const skills = await profile.searchSkills(text, (progress) => {
        if (request.current === id) setFound({ kind: "loading", progress });
      });
      if (request.current === id) setFound({ kind: "ready", skills });
    } catch (error) {
      if (request.current === id) setFound({ kind: "failed", message: errorMessage(error) });
    }
  }

  useEffect(() => {
    request.current++;
    if (!text || !hostId) return;
    setFound({ kind: "loading", progress: null });
    const timer = setTimeout(() => void search(), parseSkillSource(text) ? 600 : 350);
    return () => {
      request.current++;
      clearTimeout(timer);
    };
  }, [text, hostId]);

  function add(skill: RemoteSkill) {
    if (profile.addSkill(skill) === "invalid") Alert.alert("Could not add skill", skill.name);
  }

  const list = text ? found : popular;
  return (
    <SettingsPage title="Add a skill">
      <View className="flex-row">
        <SearchField
          inputRef={fieldRef}
          autoFocus={false}
          accessibilityLabel="Skill search or source"
          clearAccessibilityLabel="Clear search"
          placeholder="Search, owner/repo, or a website"
          value={query}
          onChangeText={setQuery}
          onSubmit={() => text && hostId && void search()}
          onClear={() => setQuery("")}
        />
      </View>
      {!hostId ? (
        <AppText className="px-2 text-foreground-muted">Connect an environment to find skills.</AppText>
      ) : list.kind === "loading" ? (
        <View className="items-center gap-3 py-10">
          <AppActivityIndicator />
          <AppText textRole="footnote" className="text-foreground-muted">
            {list.progress ? skillProgressLabel(list.progress) : text ? "Searching…" : "Loading popular skills…"}
          </AppText>
        </View>
      ) : list.kind === "failed" ? (
        <EmptyState variant="plain" title="Could not find skills" detail={list.message} actionLabel="Try again" onAction={() => void search()} />
      ) : list.skills.length === 0 ? (
        text ? (
          <EmptyState variant="plain" title={`No skills match “${text}”`} detail="Try fewer words. If you know the repository, enter owner/repo to see every skill in it." />
        ) : (
          <AppText className="px-2 text-foreground-muted">
            Search skills.sh by name. To see every skill of one source, enter a repository (owner/repo), a website, or an npx skills add command.
          </AppText>
        )
      ) : (
        <SettingsSection title={text ? undefined : "Popular on skills.sh"}>
          {list.skills.map((skill) => {
            const isInProfile = profile.hasSkill(skill);
            const detail = isInProfile
              ? `${skillOwner(skill)} · In your profile`
              : `${skillOwner(skill)}${skill.installs ? ` · ${skill.installs} installs` : ""}`;
            return (
              <RowPressable
                key={skill.id}
                accessibilityRole="button"
                accessibilityLabel={`${skill.name}, ${detail}`}
                onPress={() => navigation.navigate("SettingsSkill", { hostId, skill })}
                className="bg-grouped-card"
              >
                <ListRowLayout
                  label={skill.name}
                  description={detail}
                  accessory={
                    <View className="-mr-3">
                      <IconButton
                        accessibilityLabel={isInProfile ? `${skill.name} is in your profile` : `Add ${skill.name} to your profile`}
                        icon={isInProfile ? "checkmark.circle" : "plus"}
                        tintColorClassName={isInProfile ? "accent-adaptive-emerald-600-400" : "accent-primary-text"}
                        onPress={isInProfile ? undefined : () => add(skill)}
                      />
                    </View>
                  }
                />
              </RowPressable>
            );
          })}
        </SettingsSection>
      )}
    </SettingsPage>
  );
}
