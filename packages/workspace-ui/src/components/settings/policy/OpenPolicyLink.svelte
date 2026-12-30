<script lang="ts">
  import { getWorkspaceContext } from "../../../contexts";
  import { Button } from "../../ui/button";

  const workspace = getWorkspaceContext();
</script>

<Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={() => workspace.selectSettingsTab("policy")}>
  Open Policy
</Button>
