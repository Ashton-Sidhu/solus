import { T3_CODE_DARK_THEME_COLORS, T3_CODE_LIGHT_THEME_COLORS } from './themePalettes'
import type { ThemeAppearance, ThemeColors } from './themePalettes'

const HTML_RENDER_MIN_HEIGHT = 80

const HTML_RENDER_MAX_HEIGHT = 2000

const HTML_RENDER_MAX_FIT_HEIGHT = 20_000

const HTML_RENDER_MAX_TITLE_LENGTH = 200

export interface HtmlRenderReference {
  readonly attachmentId: string
  readonly title: string
  readonly height: number
  readonly heights?: ReadonlyArray<readonly [width: number, height: number]>
}

const HTML_RENDER_COLUMN_WIDTH = 728

type Fields<Name extends string> = { readonly [Key in Name]?: unknown }

function hasFields<Name extends string>(value: unknown): value is Fields<Name> {
  return typeof value === 'object' && value !== null
}

function measuredHeight(heights: NonNullable<HtmlRenderReference['heights']>, width: number) {
  const above = heights.findIndex(([measuredWidth]) => measuredWidth >= width)
  if (above === -1) return heights[heights.length - 1]![1]
  const low = heights[above]![0] === width ? above : Math.max(0, above - 1)
  return Math.max(heights[low]![1], heights[above]![1])
}

export function htmlRenderFrameHeight(
  reference: HtmlRenderReference,
  width: number,
  contentHeight?: number,
) {
  if (contentHeight !== undefined) {
    return Math.min(
      HTML_RENDER_MAX_FIT_HEIGHT,
      Math.max(HTML_RENDER_MIN_HEIGHT, Math.ceil(contentHeight)),
    )
  }
  const heights = reference.heights
  if (heights === undefined || heights.length === 0) {
    return clampHtmlRenderHeight(reference.height)
  }
  const cap =
    measuredHeight(heights, HTML_RENDER_COLUMN_WIDTH) > reference.height
      ? reference.height
      : HTML_RENDER_MAX_HEIGHT
  return clampHtmlRenderHeight(Math.min(cap, measuredHeight(heights, width)))
}

export function htmlRenderFileName(title: string) {
  const name = title
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
    .trim()
  return `${name || 'Page'}.html`
}

export function clampHtmlRenderHeight(height: number): number {
  return Math.min(HTML_RENDER_MAX_HEIGHT, Math.max(HTML_RENDER_MIN_HEIGHT, Math.round(height)))
}

interface HtmlRenderFonts {
  readonly sans: string
  readonly mono: string
}

export const HTML_RENDER_DEFAULT_FONTS: HtmlRenderFonts = {
  sans: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
  mono: '"SF Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace',
}

export interface HtmlRenderTheme {
  readonly appearance: ThemeAppearance
  readonly variables: Readonly<Record<string, string>>
}

const FIXED_COLORS = {
  light: {
    success: '#10b981',
    successForeground: '#047857',
    info: '#3b82f6',
    infoForeground: '#1d4ed8',
    chart: ['#0d9488', '#d97706', '#9333ea', '#e11d48', '#65a30d'],
  },
  dark: {
    success: '#10b981',
    successForeground: '#34d399',
    info: '#3b82f6',
    infoForeground: '#60a5fa',
    chart: ['#2dd4bf', '#fbbf24', '#c084fc', '#fb7185', '#a3e635'],
  },
} as const

export function htmlRenderTheme(
  colors: ThemeColors,
  appearance: ThemeAppearance,
  fonts: HtmlRenderFonts = HTML_RENDER_DEFAULT_FONTS,
): HtmlRenderTheme {
  const fixed = FIXED_COLORS[appearance]
  return {
    appearance,
    variables: {
      '--background': colors.canvas,
      '--foreground': colors.text,
      '--muted': colors.muted,
      '--muted-foreground': colors.mutedForeground,
      '--card': colors.surface,
      '--card-foreground': colors.text,
      '--popover': colors.surfaceOverlay,
      '--popover-foreground': colors.text,
      '--secondary': colors.secondary,
      '--secondary-foreground': colors.secondaryForeground,
      '--border': colors.border,
      '--input': colors.input,
      '--ring': colors.focus,
      '--primary': colors.messageAction,
      '--primary-foreground': colors.messageActionForeground,
      '--accent': colors.accent,
      '--accent-foreground': colors.accentForeground,
      '--accent-surface': colors.accentSurface,
      '--accent-surface-foreground': colors.accentSurfaceForeground,
      '--destructive': colors.error,
      '--destructive-foreground': colors.errorForeground,
      '--destructive-surface': colors.errorSurface,
      '--warning': colors.warning,
      '--warning-foreground': colors.warningForeground,
      '--warning-surface': colors.warningSurface,
      '--success': fixed.success,
      '--success-foreground': fixed.successForeground,
      '--info': fixed.info,
      '--info-foreground': fixed.infoForeground,
      '--code-background': colors.codeBackground,
      '--code-foreground': colors.codeForeground,
      '--chart-1': colors.accent,
      ...Object.fromEntries(fixed.chart.map((color, index) => [`--chart-${index + 2}`, color])),
      '--radius': '0.625rem',
      '--font-sans': fonts.sans,
      '--font-mono': fonts.mono,
    },
  }
}

const HOST_CONTEXT_CHANGED_METHOD = 'ui/notifications/host-context-changed'

const OPEN_IMAGE_METHOD = 't3/notifications/open-image'

interface HtmlRenderImage {
  readonly src: string
  readonly name: string
}

function readHtmlRenderImage(src: unknown, name: unknown): HtmlRenderImage | undefined {
  if (typeof src !== 'string' || !/^(?:https?:\/\/|data:image\/)/i.test(src)) return undefined
  const trimmed = typeof name === 'string' ? name.trim() : ''
  const last = trimmed.charCodeAt(HTML_RENDER_MAX_TITLE_LENGTH - 1)
  const end = HTML_RENDER_MAX_TITLE_LENGTH - (last >= 0xd800 && last <= 0xdbff ? 1 : 0)
  const label = trimmed.slice(0, end)
  return { src, name: label || 'Image' }
}

export function readHtmlRenderImageRequest(
  data: unknown,
): { readonly images: ReadonlyArray<HtmlRenderImage>; readonly index: number } | undefined {
  if (!hasFields<'jsonrpc' | 'method' | 'params'>(data)) return undefined
  const { jsonrpc, method, params } = data
  if (jsonrpc !== '2.0' || method !== OPEN_IMAGE_METHOD) return undefined
  if (!hasFields<'src' | 'name' | 'images' | 'index'>(params)) return undefined
  const { src, name, images, index } = params
  const clicked = readHtmlRenderImage(src, name)
  if (clicked === undefined) return undefined
  const gallery: HtmlRenderImage[] = []
  let at = -1
  if (Array.isArray(images)) {
    images.forEach((entry: unknown, position) => {
      if (!hasFields<'src' | 'name'>(entry)) return
      const image = readHtmlRenderImage(entry.src, entry.name)
      if (image === undefined) return
      if (position === index) at = gallery.length
      gallery.push(image)
    })
  }
  return at >= 0 && gallery[at]?.src === clicked.src
    ? { images: gallery, index: at }
    : { images: [clicked], index: 0 }
}

const THEME_FRAGMENT_KEY = 't3-theme'

export function htmlRenderThemeFragment(theme: HtmlRenderTheme): string {
  return `#${THEME_FRAGMENT_KEY}=${encodeURIComponent(JSON.stringify(theme))}`
}

export function htmlRenderThemeMessage(theme: HtmlRenderTheme) {
  return {
    jsonrpc: '2.0',
    method: HOST_CONTEXT_CHANGED_METHOD,
    params: { theme: theme.appearance, styles: { variables: theme.variables } },
  } as const
}

const BASE_CSS =
  'html{box-sizing:border-box;padding:8px;background:var(--background);color:var(--foreground);font-family:var(--font-sans);font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%;scrollbar-width:none}' +
  'html::-webkit-scrollbar{display:none}body{margin:0}code,kbd,pre,samp{font-family:var(--font-mono)}' +
  ':where(:focus-visible){outline:2px solid var(--ring)}:focus-visible{outline-width:2px!important;outline-offset:-2px!important}' +
  ':where(img:not(a[href] img,button img)){cursor:zoom-in}'

function rootRule(theme: HtmlRenderTheme): string {
  const declarations = Object.entries(theme.variables)
    .map(([name, value]) => `${name}:${value};`)
    .join('')
  return `:root{color-scheme:${theme.appearance};${declarations}}`
}

export const HTML_RENDER_NATIVE_OPEN_IMAGE_SCRIPT = `(function(){window.addEventListener("click",function(e){var t=e.composedPath()[0],u;if(!e.isTrusted||e.defaultPrevented||e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||!t||t.tagName!=="IMG"||t.closest("a[href],button"))return;u=t.currentSrc||t.src;if(u)setTimeout(function(){var g=[],i=-1;if(e.defaultPrevented)return;Array.prototype.forEach.call(document.images,function(m){var v=m.currentSrc||m.src;if(!v||m.closest("a[href],button"))return;if(m===t)i=g.length;g.push({src:v,name:m.alt||m.title||""});});window.ReactNativeWebView.postMessage(JSON.stringify({jsonrpc:"2.0",method:${JSON.stringify(OPEN_IMAGE_METHOD)},params:{src:u,name:t.alt||t.title||"",images:g,index:i}}));});});})();true;`

const BOOTSTRAP_SCRIPT = `(function(){var s=document.getElementById("t3-theme");if(!s)return;var b=${JSON.stringify(BASE_CSS)};function a(t){if(!t||typeof t!=="object"||!t.variables||typeof t.variables!=="object")return;var c=":root{color-scheme:"+(t.appearance==="light"?"light":"dark")+";";for(var k in t.variables){if(/^--[a-z0-9-]+$/.test(k))c+=k+":"+String(t.variables[k]).replace(/[;{}<>]/g,"")+";";}s.textContent=c+"}"+b;}window.addEventListener("message",function(e){var d=e.data,p=d&&d.params;if(d&&d.jsonrpc==="2.0"&&d.method===${JSON.stringify(HOST_CONTEXT_CHANGED_METHOD)}&&p&&p.styles)a({appearance:p.theme,variables:p.styles.variables});});document.addEventListener("click",function(e){var l=e.isTrusted?e.composedPath().find(function(t){return t&&t.matches&&t.matches("a[href]");}):null,u;if(!l)return;try{u=new URL(l.getAttribute("href"),document.baseURI);}catch(x){return;}if(!/^https?:$/.test(u.protocol)||u.href.split("#")[0]===location.href.split("#")[0])return;l.setAttribute("target","_blank");l.setAttribute("rel","noopener");},true);document.addEventListener("click",function(e){var t=e.composedPath()[0],l=t&&t.closest?t.closest("label,a[href],button,input,select,textarea"):null,c=l&&l.tagName==="LABEL"?l.control:null;if(e.isTrusted&&c&&document.activeElement!==c)c.focus({preventScroll:true});},true);})();`

function hasViewportMeta(markup: string): boolean {
  for (const [, attrs = ''] of markup.matchAll(/<meta(?=[\s/])((?:[^"'<>]|"[^"]*"|'[^']*')*)>/gi)) {
    for (const [, attrName, doubleQuoted, singleQuoted, unquoted] of attrs.matchAll(
      /([^\s"'/<=>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,
    )) {
      if (attrName?.toLowerCase() === 'name') {
        const value = doubleQuoted ?? singleQuoted ?? unquoted
        if (value?.toLowerCase() === 'viewport') return true
        break
      }
    }
  }
  return false
}

function bootstrapMarkup(markup: string): string {
  const dark = htmlRenderTheme(T3_CODE_DARK_THEME_COLORS, 'dark')
  const light = htmlRenderTheme(T3_CODE_LIGHT_THEME_COLORS, 'light')
  const defaultCss = `${rootRule(dark)}@media (prefers-color-scheme: light){${rootRule(light)}}${BASE_CSS}`
  return [
    /<meta\s[^<>]*charset/i.test(markup.slice(0, 4096)) ? '' : '<meta charset="utf-8">',
    hasViewportMeta(markup)
      ? ''
      : '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<style id="t3-theme">${defaultCss}</style>`,
    `<script>${BOOTSTRAP_SCRIPT}</script>`,
  ].join('')
}

const blankNonMarkup = (html: string) => {
  const scan = html.replace(
    /<!--[\s\S]*?(?:-->|$)|<(script|style|textarea|title|xmp|iframe|noembed|noframes|noscript)\b[\s\S]*?(?:<\/\1\s*>|$)|<plaintext\b[\s\S]*$/gi,
    (match) => ' '.repeat(match.length),
  )
  const parts: string[] = []
  let depth = 0
  let start = 0
  let at = 0
  for (const match of scan.matchAll(/<(\/?)template(?:\s(?:[^"'<>]|"[^"]*"|'[^']*')*)?\/?>/gi)) {
    if (!match[1]) {
      if (depth++ === 0) start = match.index
    } else if (depth > 0 && --depth === 0) {
      const end = match.index + match[0].length
      parts.push(scan.slice(at, start), ' '.repeat(end - start))
      at = end
    }
  }
  if (depth > 0) {
    parts.push(scan.slice(at, start), ' '.repeat(scan.length - start))
    at = scan.length
  }
  parts.push(scan.slice(at))
  return parts.join('')
}

export function injectHtmlRenderBootstrap(html: string): string {
  const scan = blankNonMarkup(html)
  const markup = bootstrapMarkup(scan)
  const headOpen = /<head(?:\s(?:[^"'<>]|"[^"]*"|'[^']*')*)?>/i.exec(scan)
  if (headOpen) {
    const at = headOpen.index + headOpen[0].length
    return html.slice(0, at) + markup + html.slice(at)
  }
  const htmlOpen = /<html(?:\s(?:[^"'<>]|"[^"]*"|'[^']*')*)?>/i.exec(scan)
  if (htmlOpen) {
    const at = htmlOpen.index + htmlOpen[0].length
    return `${html.slice(0, at)}<head>${markup}</head>${html.slice(at)}`
  }
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)
  if (doctype) {
    const at = doctype[0].length
    return `${html.slice(0, at)}<head>${markup}</head>${html.slice(at)}`
  }
  return `<!doctype html><head>${markup}</head>${html}`
}
