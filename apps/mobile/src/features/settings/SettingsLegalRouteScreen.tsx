import type { StaticScreenProps } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { SettingsLegalDocumentRouteScreen } from "./components/SettingsLegalDocumentRouteScreen";
import { legalDocumentUrl, type LegalDocument } from "./lib/legal-document-url";

export function SettingsLegalRouteScreen({
  route,
}: StaticScreenProps<{ document?: LegalDocument } | undefined>) {
  const gt = useGT();
  const document = route.params?.document === "terms" ? "terms" : "privacy";
  return (
    <SettingsLegalDocumentRouteScreen
      documentName={document === "terms" ? gt("Terms of Service") : gt("Privacy Policy")}
      documentUrl={legalDocumentUrl(document)}
    />
  );
}
