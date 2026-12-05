

import { sandboxThemeCss, wrapSandboxDocument, type SandboxAppFrame } from "@solus/contracts/artifact-sandbox";

export function buildSandboxThemeCss(isDark: boolean): string {
  const root = document.documentElement;
  const key = `${isDark}|${root.className}|${root.getAttribute("style") ?? ""}`;
  if (palette?.root === root && palette.key === key) return palette.css;
  const cs = getComputedStyle(root);
  const css = `${sandboxThemeCss(isDark, (name) => cs.getPropertyValue(name).trim())}html,body{background:transparent!important}`;
  palette = { root, key, css };
  return css;
}

let palette: { root: Element; key: string; css: string } | null = null;

export function wrapSandboxSrcdoc(inner: string, isDark: boolean, isolated = false, app?: SandboxAppFrame): string {
  return wrapSandboxDocument(inner, buildSandboxThemeCss(isDark), isolated, app);
}
