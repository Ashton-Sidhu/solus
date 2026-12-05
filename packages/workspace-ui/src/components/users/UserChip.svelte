<script lang="ts">
  import { userColorIndex, userKey, type User } from "@solus/contracts/user";
  import UserAvatar from "./UserAvatar.svelte";
  import { chipName, presenceTint } from "./lib/users";

  interface Props {
    user: User;
    size?: 14 | 16 | 18 | 20 | 24;
    short?: boolean;
    class?: string;
  }
  let { user, size = 14, short = false, class: className = "" }: Props = $props();
</script>

<span
  class="inline-flex max-w-[12rem] items-baseline gap-1 align-baseline font-medium whitespace-nowrap {className}"
  style:color={presenceTint(userColorIndex(user)).ink}
  data-testid="user-chip"
  data-user={userKey(user.id)}
>
  <UserAvatar {user} {size} class="self-center" />
  <span class="truncate">{chipName(user, short)}</span>
</span>
