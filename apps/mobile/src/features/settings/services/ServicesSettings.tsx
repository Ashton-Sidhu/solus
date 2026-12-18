import { useCallback, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";
import { servicesConsoleUrl } from "@solus/client-core/service-installations";
import { CALLBACK_FAILS_TEXT, serviceReachText } from "@solus/contracts/services";
import { useListened } from "@solus-mobile/app/app-context";
import { solus } from "../../../runtime";
import { SettingsRow } from "../components/SettingsRow";
import { SettingsSection } from "../components/SettingsSection";
import { Note } from "../SettingsFeedback";
import { SettingsPage } from "../SettingsPages";
import { openOnSolusCloud, ServiceInstallationSheet } from "./ServiceInstallationSheet";

export function ServicesSettings() {
  const account = useListened(solus.account.changes, () => solus.account.view);
  const directory = useListened(solus.account.changes, () => solus.account.directory);
  return (
    <SettingsPage title="Services">
      {account.kind !== "signed-in" ? (
        <Note>Sign in to Solus Cloud to see the services that work for you.</Note>
      ) : directory.kind === "error" ? (
        <SettingsSection>
          <Note>{directory.message}</Note>
          <SettingsRow
            icon="arrow.clockwise"
            label="Try again"
            onPress={() => void solus.account.refreshDirectory()}
          />
        </SettingsSection>
      ) : directory.kind !== "loaded" ? (
        <Note>Loading your organizations…</Note>
      ) : directory.organizations.length === 0 ? (
        <Note>You are not a member of an organization. A service works in one organization.</Note>
      ) : (
        directory.organizations.map((organization) => (
          <OrganizationServices
            key={`${account.identity.sub}/${organization.organizationId}`}
            consoleUrl={account.origin}
            organizationId={organization.organizationId}
            name={organization.name}
          />
        ))
      )}
    </SettingsPage>
  );
}

function OrganizationServices({
  consoleUrl,
  organizationId,
  name,
}: {
  consoleUrl: string;
  organizationId: string;
  name: string;
}) {
  const view = useListened(solus.services.changes, () => solus.services.viewFor(organizationId));
  const [openId, setOpenId] = useState<string | null>(null);
  const load = useCallback(() => void solus.services.load(organizationId), [organizationId]);
  useFocusEffect(load);
  const installations = view.status === "ready" ? view.installations : [];
  const open = installations.find((installation) => installation.id === openId);
  return (
    <>
      <SettingsSection
        title={name}
        footer="Install, register, and change the projects and hosts of a service on Solus Cloud."
      >
        {view.status === "loading" ? <Note>Loading the services…</Note> : null}
        {view.status === "forbidden" ? (
          <Note>You do not have access to this organization any more.</Note>
        ) : null}
        {view.status === "signed-out" ? (
          <Note>Sign in to Solus Cloud again to see the services.</Note>
        ) : null}
        {view.status === "offline" || view.status === "error" ? (
          <>
            <Note>
              {view.status === "offline" ? "Solus could not reach your account." : view.message}
            </Note>
            <SettingsRow icon="arrow.clockwise" label="Try again" onPress={load} />
          </>
        ) : null}
        {view.status === "ready" && installations.length === 0 ? (
          <Note>No service works here.</Note>
        ) : null}
        {installations.map((installation) => (
          <SettingsRow
            key={installation.id}
            icon="link"
            label={installation.service.name}
            value={`Works for ${installation.isSponsor ? "you" : installation.sponsor.name}: ${serviceReachText(installation)}${installation.service.callbackFailingSince ? `. ${CALLBACK_FAILS_TEXT}` : ""}`}
            valuePosition="below"
            onPress={() => setOpenId(installation.id)}
          />
        ))}
        <SettingsRow
          icon="plus"
          label="Install or register"
          onPress={() => void openOnSolusCloud(servicesConsoleUrl(consoleUrl, organizationId))}
        />
      </SettingsSection>
      {open ? (
        <ServiceInstallationSheet
          key={open.id}
          installation={open}
          consoleUrl={consoleUrl}
          onClose={() => setOpenId(null)}
        />
      ) : null}
    </>
  );
}
