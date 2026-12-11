import type { ImageSourcePropType } from "react-native";

const LOGOS = {
  claude: require("../../../../assets/outside-apps/claude.png"),
  chatgpt: require("../../../../assets/outside-apps/chatgpt.png"),
  "grok-bot": require("../../../../assets/outside-apps/grokbot.png"),
  poke: require("../../../../assets/outside-apps/poke.png"),
  muse: require("../../../../assets/outside-apps/muse.png"),
  instinct: require("../../../../assets/outside-apps/instinct.png"),
} satisfies Record<string, ImageSourcePropType>;

const hasLogo = (guideId: string): guideId is keyof typeof LOGOS => Object.hasOwn(LOGOS, guideId);

export function outsideAppLogo(guideId: string): ImageSourcePropType | null {
  return hasLogo(guideId) ? LOGOS[guideId] : null;
}
