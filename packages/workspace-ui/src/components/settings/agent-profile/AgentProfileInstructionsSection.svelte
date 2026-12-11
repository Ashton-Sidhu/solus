<script lang="ts">
  import { MAX_INSTRUCTIONS } from "@solus/contracts/settings";
  import SavedTextField from "../../code-editor/SavedTextField.svelte";
  import { getSettingsContext } from "../../../contexts";
  import { savedOrProblem } from "../lib/unsaved-settings";
  import SettingsSection from "../SettingsSection.svelte";
  import SettingsRow from "../SettingsRow.svelte";
  import { managedSetting } from "../policy/managed-setting.svelte";
  import ModelInstructionsSetting from "./ModelInstructionsSetting.svelte";

  const theme = getSettingsContext();
</script>

<SettingsSection label="Instructions" description="Sent with every prompt on every host.">
  <SettingsRow label="Extra instructions" managed={managedSetting("extraInstructions")} description="Added to the system prompt of every agent." testId="agent-profile-extra-instructions">
    {#snippet body()}
      <SavedTextField
        draftKey="settings/extra-instructions"
        language="markdown"
        label="Extra instructions"
        value={theme.extraInstructions}
        onSave={(text) => savedOrProblem(theme.setPersonal("extraInstructions", text))}
        maxLength={MAX_INSTRUCTIONS}
        placeholder="Prefer concise answers. Use specific libraries. Follow my writing style."
      />
    {/snippet}
  </SettingsRow>
  <ModelInstructionsSetting />
</SettingsSection>
