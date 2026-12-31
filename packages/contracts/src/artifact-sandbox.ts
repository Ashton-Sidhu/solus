


const THEME_TOKENS = [
  ['--background', '--solus-container-bg'],
  ['--foreground', '--solus-text-primary'],
  ['--muted', '--solus-render-raised'],
  ['--muted-foreground', '--solus-render-text-muted'],
  ['--card', '--solus-container-bg'],
  ['--card-foreground', '--solus-text-primary'],
  ['--popover', '--solus-popover-bg'],
  ['--popover-foreground', '--solus-text-primary'],
  ['--secondary', '--solus-render-raised'],
  ['--secondary-foreground', '--solus-text-primary'],
  ['--border', '--solus-render-border'],
  ['--input', '--solus-render-border-strong'],
  ['--ring', '--solus-render-accent'],
  ['--primary', '--solus-render-accent'],
  ['--primary-foreground', '--solus-render-on-accent'],
  ['--accent', '--solus-render-accent'],
  ['--accent-foreground', '--solus-render-on-accent'],
  ['--accent-surface', '--solus-render-selection'],
  ['--accent-surface-foreground', '--solus-text-primary'],
  ['--brand', '--solus-accent'],
  ['--brand-foreground', '--solus-text-on-accent'],
  ['--destructive', '--solus-art-negative'],
  ['--destructive-foreground', '--solus-art-negative'],
  ['--success', '--solus-art-positive'],
  ['--success-foreground', '--solus-art-positive'],
  ['--code-background', '--solus-render-raised'],
  ['--code-foreground', '--solus-text-primary'],
  ['--chart-1', '--solus-render-1'],
  ['--chart-2', '--solus-render-2'],
  ['--chart-3', '--solus-render-3'],
  ['--chart-4', '--solus-render-4'],
  ['--chart-5', '--solus-render-5'],
  ['--chart-6', '--solus-render-6'],
  ['--font-sans', '--solus-font-family'],
] as const satisfies ReadonlyArray<readonly [token: string, solusVariable: `--solus-${string}`]>;


const FIXED_COLORS = {
  light: { warning: '#d97706', warningForeground: '#b45309', warningSurface: 'color-mix(in oklab,#f59e0b 12%,transparent)', info: '#2a71d6', infoForeground: '#1d4ed8' },
  dark: { warning: '#fbbf24', warningForeground: '#fcd34d', warningSurface: 'color-mix(in oklab,#fbbf24 9%,transparent)', info: '#4aa3ff', infoForeground: '#7cbcff' },
} as const;

function fixedTokens(isDark: boolean): string[] {
  const fixed = FIXED_COLORS[isDark ? 'dark' : 'light'];
  return [
    '--destructive-surface:color-mix(in srgb,var(--destructive) 14%,transparent)',
    `--warning:${fixed.warning}`,
    `--warning-foreground:${fixed.warningForeground}`,
    `--warning-surface:${fixed.warningSurface}`,
    `--info:${fixed.info}`,
    `--info-foreground:${fixed.infoForeground}`,
    '--radius:0.625rem',
    '--font-mono:"SF Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace',
  ];
}


const LEGACY_THEME_VARS = [
  '--solus-container-bg',
  '--solus-container-bg-collapsed',
  '--solus-surface-primary',
  '--solus-surface-secondary',
  '--solus-text-primary',
  '--solus-text-secondary',
  '--solus-text-tertiary',
  '--solus-accent',
  '--solus-accent-light',
  '--solus-accent-soft',
  '--solus-accent-border',
  '--solus-accent-border-medium',
  '--solus-tool-border',
  '--solus-font-family',
  '--solus-art-surface',
  '--solus-art-raised',
  '--solus-art-border',
  '--solus-art-border-strong',
  '--solus-art-1',
  '--solus-art-2',
  '--solus-art-3',
  '--solus-art-4',
  '--solus-art-5',
  '--solus-art-6',
  '--solus-art-positive',
  '--solus-art-negative',
  '--solus-surface-hover',
  '--solus-container-border',
  '--solus-input-border',
  '--solus-input-focus-border',
  '--solus-stop-bg',
  '--solus-sidebar-bg',
] as const;


export type SolusThemeVariable =
  | (typeof THEME_TOKENS)[number][1]
  | (typeof LEGACY_THEME_VARS)[number];

export const SOLUS_THEME_SNAPSHOT = {
  light: {
    '--solus-container-bg': '#fffffd',
    '--solus-render-raised': 'color-mix(in oklch, var(--solus-text-primary) 5%, transparent)',
    '--solus-render-border': 'color-mix(in oklch, var(--solus-text-primary) 10%, transparent)',
    '--solus-render-border-strong': 'color-mix(in oklch, var(--solus-text-primary) 18%, transparent)',
    '--solus-render-text-muted': 'color-mix(in oklch, var(--solus-text-primary) 70%, transparent)',
    '--solus-render-accent': '#d97757',
    '--solus-render-on-accent': '#ffffff',
    '--solus-render-selection': 'color-mix(in oklab, #467cc0 10%, transparent)',
    '--solus-render-1': '#467cc0',
    '--solus-render-2': '#00908a',
    '--solus-render-3': '#ebb517',
    '--solus-render-4': '#746fbe',
    '--solus-render-5': '#b65964',
    '--solus-render-6': '#d97757',
    '--solus-text-primary': '#2a2618',
    '--solus-art-raised': '#f7f4ec',
    '--solus-text-secondary': '#484538',
    '--solus-art-surface': '#fdfcf9',
    '--solus-popover-bg': '#ffffff',
    '--solus-art-border': '#ebe5d8',
    '--solus-art-border-strong': '#d9d0bd',
    '--solus-accent': '#d97757',
    '--solus-text-on-accent': '#ffffff',
    '--solus-art-negative': '#c9302d',
    '--solus-art-positive': '#26894c',
    '--solus-art-4': '#0d9488',
    '--solus-art-5': '#1b4ed8',
    '--solus-art-6': '#9333ea',
    '--solus-art-1': '#e11d48',
    '--solus-art-3': '#34c26f',
    '--solus-font-family': "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif",
    '--solus-container-bg-collapsed': '#faf9f4',
    '--solus-surface-primary': '#f3f3f3',
    '--solus-surface-secondary': '#dddad2',
    '--solus-text-tertiary': '#7d7a6e',
    '--solus-accent-light': 'rgba(217, 119, 87, 0.07)',
    '--solus-accent-soft': 'rgba(217, 119, 87, 0.12)',
    '--solus-accent-border': 'rgba(217, 119, 87, 0.19)',
    '--solus-accent-border-medium': 'rgba(217, 119, 87, 0.25)',
    '--solus-tool-border': '#dddad2',
    '--solus-art-2': '#f59e0b',
    '--solus-surface-hover': 'color-mix(in oklch, var(--foreground) 6%, transparent)',
    '--solus-container-border': '#d2cfc5',
    '--solus-input-border': '#dddad2',
    '--solus-input-focus-border': 'rgba(217, 119, 87, 0.45)',
    '--solus-stop-bg': '#ef4444',
    '--solus-sidebar-bg': '#f9f8f4',
  },
  dark: {
    '--solus-container-bg': '#262522fa',
    '--solus-render-raised': 'color-mix(in oklch, var(--solus-text-primary) 7%, transparent)',
    '--solus-render-border': 'color-mix(in oklch, var(--solus-text-primary) 12%, transparent)',
    '--solus-render-border-strong': 'color-mix(in oklch, var(--solus-text-primary) 20%, transparent)',
    '--solus-render-text-muted': 'color-mix(in oklch, var(--solus-text-primary) 70%, transparent)',
    '--solus-render-accent': '#e68e6b',
    '--solus-render-on-accent': '#2c1a12',
    '--solus-render-selection': 'color-mix(in oklab, #87bafd 14%, transparent)',
    '--solus-render-1': '#87bafd',
    '--solus-render-2': '#4eccd3',
    '--solus-render-3': '#dcaf61',
    '--solus-render-4': '#b0adfb',
    '--solus-render-5': '#f59aa2',
    '--solus-render-6': '#e68e6b',
    '--solus-text-primary': '#f0ede5',
    '--solus-art-raised': '#36332d',
    '--solus-text-secondary': '#bdbab3',
    '--solus-art-surface': '#2c2a26',
    '--solus-popover-bg': '#3a3935',
    '--solus-art-border': 'rgba(255, 240, 215, 0.11)',
    '--solus-art-border-strong': 'rgba(255, 240, 215, 0.2)',
    '--solus-accent': '#e68e6b',
    '--solus-text-on-accent': '#2c1a12',
    '--solus-art-negative': '#f75d59',
    '--solus-art-positive': '#2ee07e',
    '--solus-art-4': '#2dd4bf',
    '--solus-art-5': '#346bf1',
    '--solus-art-6': '#c084fc',
    '--solus-art-1': '#fb7185',
    '--solus-art-3': '#2ee07e',
    '--solus-font-family': "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif",
    '--solus-container-bg-collapsed': '#222120fa',
    '--solus-surface-primary': '#303030',
    '--solus-surface-secondary': '#3a3935',
    '--solus-text-tertiary': '#8d8a83',
    '--solus-accent-light': '#e68e6b1a',
    '--solus-accent-soft': '#e68e6b29',
    '--solus-accent-border': '#e68e6b3d',
    '--solus-accent-border-medium': '#e68e6b4d',
    '--solus-tool-border': '#ffffff1f',
    '--solus-art-2': '#fbbf24',
    '--solus-surface-hover': 'color-mix(in oklch, var(--foreground) 6%, transparent)',
    '--solus-container-border': '#ffffff20',
    '--solus-input-border': '#ffffff1f',
    '--solus-input-focus-border': 'rgba(217, 119, 87, 0.45)',
    '--solus-stop-bg': '#ef4444',
    '--solus-sidebar-bg': '#262522',
  },
} as const satisfies Record<'light' | 'dark', Record<SolusThemeVariable, string>>




const CSP_META =
  `<meta http-equiv="Content-Security-Policy" content="` +
  `default-src 'none'; ` +
  `script-src 'unsafe-inline' https:; ` +
  `style-src 'unsafe-inline' https:; ` +
  `img-src data: blob: https:; ` +
  `font-src data: https:; ` +
  `connect-src https:; ` +
  `media-src data: blob: https:">`;




const ISOLATED_CSP_META =
  `<meta http-equiv="Content-Security-Policy" content="` +
  `default-src 'none'; ` +
  `script-src 'unsafe-inline'; ` +
  `style-src 'unsafe-inline'; ` +
  `img-src data: blob:; ` +
  `font-src data:; ` +
  `media-src data: blob:; ` +
  `connect-src 'none'; ` +
  `form-action 'none'; ` +
  `base-uri 'none'">`;




const APP_NETWORK_HOST = /^(?:\*\.)?[a-z0-9.-]+(?::\d{1,5})?$/i;

function appCspMeta(network: readonly string[]): string {
  const hosts = network.includes("*")
    ? ["https:", "wss:"]
    : network.filter((host) => APP_NETWORK_HOST.test(host)).flatMap((host) => [`https://${host}`, `wss://${host}`]);
  const reach = hosts.join(" ");
  return (
    `<meta http-equiv="Content-Security-Policy" content="` +
    `default-src 'none'; ` +
    `script-src 'unsafe-inline'; ` +
    `style-src 'unsafe-inline'; ` +
    `img-src data: blob: ${reach}; ` +
    `font-src data:; ` +
    `media-src data: blob: ${reach}; ` +
    `connect-src ${reach || "'none'"}; ` +
    `form-action 'none'; ` +
    `base-uri 'none'">`
  );
}



const APP_WINDOW_STYLE = `<style>html{overflow:auto;scrollbar-width:thin;height:100%}body{min-height:100%}</style>`;





const APP_NATIVE_STYLE = `<style>:root{--muted:var(--solus-surface-hover);--muted-foreground:var(--solus-text-tertiary);--primary:var(--solus-accent);--primary-foreground:var(--brand-foreground);--secondary:var(--solus-accent-light);--secondary-foreground:var(--solus-accent);--accent:var(--solus-surface-hover);--accent-foreground:var(--solus-text-primary);--destructive:var(--solus-stop-bg);--border:var(--solus-container-border);--input:var(--solus-input-border);--ring:var(--solus-input-focus-border);--sidebar:var(--solus-sidebar-bg);--sidebar-accent:var(--solus-surface-hover);--sidebar-border:var(--solus-container-border);--radius:0.5rem}html{font-size:16px}body{font-size:0.875rem;line-height:1.1875rem}</style>`;






function appBridge(isDesktop: boolean): string {
  return `<script>(function(){
  if (window.solusApp) return;
  var pending = {}, listeners = [], next = 1, native = window.ReactNativeWebView;
  function post(message){
    if (native) native.postMessage(JSON.stringify(message));
    else if (parent !== window) parent.postMessage(message, "*");
    else return false;
    return true;
  }
  window.addEventListener("message", function(event){
    var data = event.data;
    if (!native && event.source !== parent) return;
    if (data && data.type === "solus-app-event") {
      if (data.event === "open-route" && data.detail && typeof data.detail.route === "string" && data.detail.route.charAt(0) === "#") location.hash = data.detail.route;
      listeners.slice().forEach(function(listener){ try { listener(data.event, data.detail); } catch (error) { console.error(error); } });
      return;
    }
    if (!data || data.type !== "solus-app-result") return;
    var call = pending[data.id];
    if (!call) return;
    delete pending[data.id];
    if (data.ok) { call.resolve(data.value); return; }
    var error = new Error(data.error || "The call failed.");
    if (data.failure && typeof data.failure.code === "string") { error.name = data.failure.code; error.failure = data.failure; }
    call.reject(error);
  });
  window.solusApp = {
    desktop: ${isDesktop},
    call: function(name, args){
      return new Promise(function(resolve, reject){
        var id = next++;
        pending[id] = { resolve: resolve, reject: reject };
        if (!post({ type: "solus-app-call", id: id, name: String(name), args: args || {} })) {
          delete pending[id];
          reject(new Error("This page is not open in Solus, so the app cannot reach its host."));
        }
      });
    },
    on: function(listener){
      listeners.push(listener);
      return function(){ listeners = listeners.filter(function(kept){ return kept !== listener; }); };
    }
  };
})();</script>`;
}



const ANCHOR_RESPONDER = `<script>(function(){
  window.addEventListener("message", function(event){
    var data = event.data;
    if (event.source !== parent || !data || data.type !== "solus-lens-anchor-query") return;
    var el = document.elementFromPoint(data.x, data.y);
    var anchor = el && el.closest ? el.closest("[data-solus-file]") : null;
    var target = anchor || el;
    var text = target ? String(target.innerText || target.textContent || "").trim().slice(0, 280) : "";
    var line = anchor ? parseInt(anchor.getAttribute("data-solus-line") || "", 10) : NaN;
    parent.postMessage({
      type: "solus-lens-anchor", id: data.id, text: text,
      path: anchor ? anchor.getAttribute("data-solus-file") : null,
      line: isNaN(line) ? null : line
    }, "*");
  });
})();</script>`;


const RESIZE_REPORTER = `<script>(function(){
  var d = document;
  window.addEventListener("message", function(event){
    if (event.source !== parent || event.data?.type !== "solus-artifact-theme"
        || typeof event.data.css !== "string") return;
    var theme = d.getElementById("solus-artifact-theme");
    if (theme) theme.textContent = event.data.css;
  });
  function measure(){
    var b = d.body, root = d.documentElement;
    if (!b) return root ? root.scrollHeight : 0;
    // A first or last child's margin collapses through body, so body's own
    // height misses it; the root box holds it. Body's top offset plus its
    // scrollHeight still counts content that overflows a root pinned to 100%.
    var top = b.getBoundingClientRect().top + (window.scrollY || 0);
    return Math.max(root.getBoundingClientRect().height,
                    top + Math.max(b.scrollHeight, b.offsetHeight));
  }
  var seenHeight = 0, seenViewport = 0, echoes = 0, growsWithViewport = false;
  function report(){
    var h = measure(), v = window.innerHeight;
    if (h === seenHeight) { seenViewport = v; return; }
    var echo = seenHeight > 0 && v > seenViewport && h > seenHeight
      && Math.abs((h - seenHeight) - (v - seenViewport)) < 1.5;
    if (echo) { if (++echoes > 1) growsWithViewport = true; } else echoes = 0;
    seenHeight = h;
    seenViewport = v;
    if (echo && growsWithViewport) return;
    try { parent.postMessage({ type: "solus-artifact-height", h: h }, "*"); } catch (e) {}
  }
  // Nothing reports before the document is parsed: this script runs ahead
  // of the render's own markup, and a render whose <script src> blocks the
  // parser would report a half-built page, then grow once it finished.
  function start(){
    var target = d.body || d.documentElement;
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(report).observe(target);
    report();
    setTimeout(report, 50);
    window.addEventListener("resize", report);
  }
  if (d.readyState !== "loading") start();
  else d.addEventListener("DOMContentLoaded", start);
  window.addEventListener("load", report);
})();</script>`;



const LINK_FORWARDER = `<script>(function(){
  if (parent === window) return;
  window.addEventListener("click", function(e){
    if (!e.isTrusted || e.defaultPrevented || e.button !== 0) return;
    var path = e.composedPath(), link = null, url;
    for (var i = 0; i < path.length && !link; i++) {
      if (path[i] && path[i].matches && path[i].matches("a[href]")) link = path[i];
    }
    if (!link) return;
    // A link to a place in the page itself stays in the page: it is how an
    // app with several pages moves between them. The frame's document has no
    // address of its own to resolve "#page" against, so the browser would
    // resolve it against the app around the frame and load that. Setting the
    // fragment moves within the page and fires hashchange.
    var href = link.getAttribute("href");
    if (href.charAt(0) === "#") { e.preventDefault(); location.hash = href; return; }
    try { url = new URL(link.getAttribute("href"), document.baseURI); } catch (x) { return; }
    if (!/^(https?|mailto):$/.test(url.protocol)) return;
    e.preventDefault();
    parent.postMessage({ type: "solus-artifact-link", url: url.href }, "*");
  });
})();</script>`;



export const RENDER_SELECTION_LIMIT = 100_000;

const SHORTCUT_FORWARDER = `<script>(function(){
  if (parent === window) return;
  var chords = [], hasSelectionMenu = false;
  function selectedText(){
    var selection = getSelection();
    return selection && !selection.isCollapsed ? selection.toString().trim().slice(0, ${RENDER_SELECTION_LIMIT}) : "";
  }
  window.addEventListener("message", function(e){
    var d = e.data;
    if (e.source !== parent || !d || d.type !== "solus-artifact-shortcuts" || !Array.isArray(d.chords)) return;
    chords = d.chords;
    hasSelectionMenu = d.hasSelectionMenu === true;
  });
  window.addEventListener("keydown", function(e){
    var target = e.composedPath()[0];
    if (!e.isTrusted || e.isComposing) return;
    if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
    var selection;
    var hit = chords.some(function(c){
      if (!c || c.code !== e.code || c.metaKey !== e.metaKey || c.ctrlKey !== e.ctrlKey
        || c.altKey !== e.altKey || c.shiftKey !== e.shiftKey) return false;
      return !c.needsSelection || !!(selection = selectedText());
    });
    if (!hit) return;
    var decide = function(v){
      window.removeEventListener("keydown", decide);
      if (v !== e || e.defaultPrevented) return;
      e.preventDefault();
      parent.postMessage({ type: "solus-artifact-key", code: e.code, key: e.key, metaKey: e.metaKey,
        ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, repeat: e.repeat, selection: selection }, "*");
    };
    window.addEventListener("keydown", decide);
    setTimeout(function(){ window.removeEventListener("keydown", decide); });
  }, true);
  window.addEventListener("contextmenu", function(e){
    if (!hasSelectionMenu || !e.isTrusted || e.defaultPrevented) return;
    var target = e.composedPath()[0];
    if (!target || !target.closest || target.isContentEditable || target.closest("input,textarea,select,img,video,audio")) return;
    var text = selectedText();
    if (!text || !getSelection().getRangeAt(0).intersectsNode(target)) return;
    e.preventDefault();
    parent.postMessage({ type: "solus-artifact-selection-menu", text: text, x: e.clientX, y: e.clientY }, "*");
  });
})();</script>`;

export function sandboxThemeCss(isDark: boolean, read: (variable: SolusThemeVariable) => string): string {
  const declarations = [
    ...THEME_TOKENS.map(([token, solusVariable]) => [token, read(solusVariable)] as const),
    ...LEGACY_THEME_VARS.map((name) => [name, read(name)] as const),
  ]
    .filter(([, value]) => value !== "")
    .map(([name, value]) => `${name}:${value}`)
    .concat(fixedTokens(isDark))
    .join(";");
  return (
    `:root{color-scheme:${isDark ? "dark" : "light"};${declarations}}` +
    `html{margin:0;background:var(--background,Canvas);color:var(--foreground);` +
    `font-family:var(--font-sans,-apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif);` +
    `font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%;` +
    `overflow:hidden;scrollbar-width:none;` +
    `text-rendering:optimizeLegibility}` +
    `body{margin:0;background:transparent;color:inherit;font:inherit;}` +
    `:where(table){color:inherit;font:inherit}` +
    `code,kbd,pre,samp{font-family:var(--font-mono)}` +
    `body>*{margin-inline:auto}` +
    `:where(input[type=range]){-webkit-appearance:none;appearance:none;height:16px;background:transparent;cursor:pointer}` +
    `:where(input[type=range]):focus-visible{outline:2px solid var(--ring);outline-offset:2px;border-radius:999px}` +
    `:where(input[type=range])::-webkit-slider-runnable-track{height:4px;border-radius:999px;background:var(--input)}` +
    `:where(input[type=range])::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:14px;margin-top:-5px;border:0;border-radius:50%;background:var(--accent)}` +
    `:where(input[type=range])::-moz-range-track{height:4px;border-radius:999px;background:var(--input)}` +
    `:where(input[type=range])::-moz-range-progress{height:4px;border-radius:999px;background:var(--accent)}` +
    `:where(input[type=range])::-moz-range-thumb{width:14px;height:14px;border:0;border-radius:50%;background:var(--accent)}` +
    `html::-webkit-scrollbar,body::-webkit-scrollbar{display:none}`
  );
}

export function wrapSandboxDocument(inner: string, themeCss: string, isolated = false, app?: SandboxAppFrame): string {
  const csp = isolated ? ISOLATED_CSP_META : app ? appCspMeta(app.network) : CSP_META;
  const responder = isolated ? ANCHOR_RESPONDER : LINK_FORWARDER;
  const isApp = app !== undefined && !isolated;
  const doctype = isApp ? "<!doctype html>" : "";
  const appParts = isApp ? APP_WINDOW_STYLE + APP_NATIVE_STYLE + appBridge(app.desktop === true) : "";
  return `${doctype}<meta charset="utf-8">${csp}<style id="solus-artifact-theme">${themeCss}</style>${RESIZE_REPORTER}${SHORTCUT_FORWARDER}${responder}${appParts}${inner}`;
}

export interface SandboxAppFrame {
  network: readonly string[];
  desktop?: boolean;
}
