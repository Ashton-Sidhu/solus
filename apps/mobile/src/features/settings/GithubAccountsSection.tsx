import {
  githubAccountRuleTarget,
  githubAccountRules,
  withGithubAccountRule,
  type GithubAccountChoice,
  type GithubAccountRule,
} from "@solus/contracts/github-auth";
import type { HostApi } from "@solus/client-core/host-api";
import { useEffect, useState } from "react";
import { Alert } from "react-native";
import { useListened } from "@solus-mobile/app/app-context";
import { AppTextInput } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { solus } from "../../runtime";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection } from "./components/SettingsSection";
import { Note, useSettingsAction } from "./SettingsFeedback";
import { useHostSettingsRead } from "./use-host-settings-read";

const ACTIVE_GH_LOGIN = "";

const readReadiness = (api: HostApi) => api.setupHostReadiness();

function loginActions(logins: readonly string[], choice: GithubAccountChoice, chosen: string) {
  const named = [choice.account, ...Object.values(choice.owners), ...Object.values(choice.repositories)].filter(
    (login): login is string => !!login,
  );
  return [...new Set([...logins, ...named])].map((login) => ({
    id: login,
    title: logins.includes(login) ? login : `${login} (not signed in to gh)`,
    state: login === chosen ? ("on" as const) : ("off" as const),
  }));
}

export function GithubAccountsSection({ hostId }: { readonly hostId: string }) {
  const readiness = useHostSettingsRead(hostId, readReadiness);
  const state = useListened(solus.hostSettings.changes, () => solus.hostSettings.stateOf(hostId));
  const admin = useListened(solus.connections.changes, () => solus.connections.may(hostId, "host.admin"));
  const { run, busy } = useSettingsAction();
  const [target, setTarget] = useState("");
  useEffect(() => {
    void solus.hostSettings.load(hostId);
  }, [hostId]);
  const choice = state.kind === "loaded" ? state.settings.githubAccounts : null;
  const logins = readiness.data?.github.ghLogins ?? [];
  if (!choice) return null;
  const rules = githubAccountRules(choice);
  if (logins.length < 2 && rules.length === 0 && !choice.account) return null;
  const save = (next: GithubAccountChoice) =>
    void run(() => solus.hostSettings.update(hostId, { githubAccounts: next }));
  const ruleTarget = githubAccountRuleTarget(target);
  const disabled = !admin || busy;
  const ruleRow = (rule: GithubAccountRule) => (
    <Menu
      key={`${rule.kind}:${rule.key}`}
      actions={[
        ...loginActions(logins, choice, rule.login),
        { id: "remove", title: "Remove rule", attributes: { destructive: true } },
      ]}
      onPressAction={({ nativeEvent: { event } }) =>
        save(withGithubAccountRule(choice, rule, event === "remove" ? null : event))
      }
    >
      <SettingsRow
        icon={rule.kind === "owners" ? "person.2" : "folder"}
        label={rule.key}
        value={rule.login}
        disabled={disabled}
      />
    </Menu>
  );
  return (
    <SettingsSection title="GitHub accounts">
      <Note>
        Choose the gh login that Solus uses on github.com for an owner or a repository. A repository rule wins over its
        owner's rule, then the default account.
      </Note>
      <Menu
        actions={[
          {
            id: ACTIVE_GH_LOGIN,
            title: "Active gh login",
            state: choice.account ? "off" : "on",
          },
          ...loginActions(logins, choice, choice.account ?? ACTIVE_GH_LOGIN),
        ]}
        onPressAction={({ nativeEvent: { event } }) => save({ ...choice, account: event || undefined })}
      >
        <SettingsRow
          icon="person.crop.circle"
          label="Default account"
          value={choice.account ?? "Active gh login"}
          disabled={disabled}
        />
      </Menu>
      {rules.map(ruleRow)}
      {admin && logins.length > 0 ? (
        <>
          <AppTextInput
            value={target}
            onChangeText={setTarget}
            accessibilityLabel="Owner or repository"
            placeholder="owner or owner/name"
            autoCapitalize="none"
            autoCorrect={false}
            className="mx-4 my-3 min-h-10 rounded-xl px-3 py-2"
          />
          <Menu
            actions={logins.map((login) => ({ id: login, title: login }))}
            onPressAction={({ nativeEvent: { event } }) => {
              if (!ruleTarget) return;
              save(withGithubAccountRule(choice, ruleTarget, event));
              setTarget("");
            }}
          >
            <SettingsRow
              icon="plus"
              label="Add rule"
              value={ruleTarget ? "Choose an account" : undefined}
              disabled={disabled || !ruleTarget}
              onPress={() => {
                if (!ruleTarget) Alert.alert("Enter an owner or an owner/name repository.");
              }}
            />
          </Menu>
        </>
      ) : null}
    </SettingsSection>
  );
}
