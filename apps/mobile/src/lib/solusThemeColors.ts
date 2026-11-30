import {
  T3_CODE_DARK_THEME_COLORS,
  T3_CODE_LIGHT_THEME_COLORS,
  type ThemeAppearance,
  type ThemeColors,
} from "@t3tools/shared/themePalettes";

// Match the Solus workspace palette in packages/workspace-ui/src/workspace.css.
// Use solid surfaces for native controls and darker ink on filled light buttons.
const lightAccent = "#d97757";
const darkAccent = "#e68e6b";
const accentInk = "#2c1a12";
const lightText = "#2a2618";
const darkText = "#f0ede5";

export const SOLUS_THEME_COLORS: Readonly<Record<ThemeAppearance, ThemeColors>> = {
  light: {
    ...T3_CODE_LIGHT_THEME_COLORS,
    canvas: "#fffffd",
    chrome: "#fbfaf6",
    toolbar: "#fbfaf6",
    toolbarForeground: lightText,
    toolbarBorder: "#d2cfc5",
    toolbarControl: "#ffffff",
    toolbarControlForeground: lightText,
    toolbarControlHover: "#f1efe7",
    surface: "#ffffff",
    surfaceRaised: "#f9f8f4",
    surfaceOverlay: "#fffdf8",
    text: lightText,
    textMuted: "#484538",
    border: "#d2cfc5",
    input: "#dddad2",
    focus: lightAccent,
    accent: lightAccent,
    accentForeground: accentInk,
    secondary: "#f1efe7",
    secondaryForeground: lightText,
    muted: "#f4f2ec",
    mutedForeground: "#6c685b",
    placeholder: "#6c685b",
    secondaryLabel: "#7d7a6e",
    iconMuted: "#7d7a6e",
    update: lightAccent,
    updateForeground: "#934529",
    updateSurface: "#faeee8",
    accentSurface: "#faeee8",
    accentSurfaceForeground: "#934529",
    messageSurface: "#f3f3f3",
    messageForeground: lightText,
    messageAction: lightAccent,
    messageActionForeground: accentInk,
    messageActionHover: "#c96442",
    codeBackground: "#f4f2ec",
    codeForeground: lightText,
    sidebar: "#f9f8f4",
    sidebarForeground: lightText,
    sidebarMutedForeground: "#6c685b",
    sidebarControlSurface: "#fffdf8",
    sidebarRowHover: "#f4f2ec",
    sidebarRowActive: "#f1efe7",
    sidebarRowSelected: "#f1efe7",
    sidebarBorder: "#d2cfc5",
    terminalBackground: "#fffffd",
    terminalForeground: lightText,
    terminalCursor: "#934529",
    terminalSelection: "#f5e3d9",
    terminalScrollbar: "#dddad2",
    terminalScrollbarHover: "#c8c5bc",
  },
  dark: {
    ...T3_CODE_DARK_THEME_COLORS,
    canvas: "#262522",
    chrome: "#302f2b",
    toolbar: "#302f2b",
    toolbarForeground: darkText,
    toolbarBorder: "#42413d",
    toolbarControl: "#302f2b",
    toolbarControlForeground: darkText,
    toolbarControlHover: "#3a3935",
    surface: "#302f2b",
    surfaceRaised: "#3a3935",
    surfaceOverlay: "#3a3935",
    text: darkText,
    textMuted: "#bdbab3",
    border: "#42413d",
    input: "#42413d",
    focus: darkAccent,
    accent: darkAccent,
    accentForeground: accentInk,
    secondary: "#3a3935",
    secondaryForeground: darkText,
    muted: "#302f2b",
    mutedForeground: "#bdbab3",
    placeholder: "#bdbab3",
    secondaryLabel: "#8d8a83",
    iconMuted: "#8d8a83",
    update: darkAccent,
    updateForeground: darkAccent,
    updateSurface: "#3d2e28",
    accentSurface: "#3d2e28",
    accentSurfaceForeground: darkAccent,
    messageSurface: "#303030",
    messageForeground: darkText,
    messageAction: darkAccent,
    messageActionForeground: accentInk,
    messageActionHover: "#d87f5c",
    codeBackground: "#393834",
    codeForeground: darkText,
    sidebar: "#302f2b",
    sidebarForeground: darkText,
    sidebarMutedForeground: "#bdbab3",
    sidebarControlSurface: "#262522",
    sidebarRowHover: "#393834",
    sidebarRowActive: "#3a3935",
    sidebarRowSelected: "#3a3935",
    sidebarBorder: "#42413d",
    terminalBackground: "#262522",
    terminalForeground: darkText,
    terminalCursor: darkAccent,
    terminalSelection: "#503c32",
    terminalScrollbar: "#42413d",
    terminalScrollbarHover: "#595752",
  },
};

export type CalloutKind = "note" | "tip" | "important" | "warning" | "caution";

export interface CalloutColors {
  /** The icon and accent. */
  readonly color: string;
  /** The kind's name; darker than the icon in light mode so it holds contrast. */
  readonly label: string;
  readonly background: string;
  readonly border: string;
}

// The fill and the border are the kind's colour over the page (6% and 18%),
// as `.prose-callout` in packages/workspace-ui/src/prose.css draws them.
const callout = (color: string, label = color): CalloutColors => ({
  color,
  label,
  background: `${color}0f`,
  border: `${color}2e`,
});

// Match the --solus-callout-* tokens in packages/workspace-ui/src/workspace.css.
export const SOLUS_CALLOUT_COLORS = {
  light: {
    note: callout("#3e63a8"),
    tip: callout("#4f8d62", "#3f7a51"),
    important: callout("#8659b5", "#7a4da8"),
    warning: callout("#b87a05", "#9a6604"),
    caution: callout("#b5473a", "#a63f33"),
  },
  dark: {
    note: callout("#93aee8"),
    tip: callout("#82c796"),
    important: callout("#bfa0e8"),
    warning: callout("#e6b157"),
    caution: callout("#ee9286"),
  },
} as const satisfies Record<ThemeAppearance, Record<CalloutKind, CalloutColors>>;
