import {
  MAX_SYNTAX_THEME_BYTES,
  parseVSCodeSyntaxTheme,
  syntaxThemeSetting,
  type SyntaxAppearance,
} from "@solus/contracts/syntax-theme";
import { getDocumentAsync } from "expo-document-picker";
import { File } from "expo-file-system";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Alert } from "react-native";

import { solus } from "../../../../solus/runtime";
import { useSyntaxTheme } from "../../../../solus/use-syntax-theme";
import { SettingsRow } from "../../components/SettingsRow";

export function SyntaxThemeRows({ appearance }: { readonly appearance: SyntaxAppearance }) {
  const gt = useGT();
  const theme = useSyntaxTheme(appearance);
  const [isReading, setIsReading] = useState(false);
  const key = syntaxThemeSetting(appearance);
  const label = appearance === "dark" ? gt("Dark syntax theme") : gt("Light syntax theme");

  async function importTheme() {
    const scope = solus.sessionCache.scope();
    const homeHostId = solus.personal.homeHostId();
    setIsReading(true);
    try {
      const selection = await getDocumentAsync({ copyToCacheDirectory: true });
      if (selection.canceled) return;
      const asset = selection.assets[0];
      if (!asset) return;
      const file = new File(asset.uri);
      try {
        if (file.size > MAX_SYNTAX_THEME_BYTES) throw new Error(gt("The theme file is too large."));
        const palette = parseVSCodeSyntaxTheme(await file.text(), asset.name);
        if (solus.sessionCache.scope() !== scope || solus.personal.homeHostId() !== homeHostId)
          return;
        if (solus.personal.set({ [key]: palette }) === "invalid") {
          throw new Error(gt("Could not save the theme."));
        }
      } finally {
        if (file.exists) file.delete();
      }
    } catch (cause) {
      Alert.alert(
        gt("Could not import the VS Code theme"),
        cause instanceof Error ? cause.message : undefined,
      );
    } finally {
      setIsReading(false);
    }
  }

  return (
    <>
      <SettingsRow
        icon="chevron.left.forwardslash.chevron.right"
        label={label}
        value={isReading ? gt("Reading…") : (theme?.name ?? gt("Import VS Code theme…"))}
        disabled={isReading}
        onPress={() => void importTheme()}
      />
      {theme ? (
        <SettingsRow
          icon="arrow.clockwise"
          label={
            appearance === "dark" ? gt("Reset dark syntax theme") : gt("Reset light syntax theme")
          }
          disabled={isReading}
          onPress={() => solus.personal.set({ [key]: null })}
        />
      ) : null}
    </>
  );
}
