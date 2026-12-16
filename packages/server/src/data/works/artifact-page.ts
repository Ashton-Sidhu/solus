import { readArtifactPageAttachmentId } from '@solus/contracts/artifact-page'
import { SOLUS_THEME_SNAPSHOT, sandboxThemeCss, wrapSandboxDocument } from '@solus/contracts/artifact-sandbox'
import type { PrArtifactFormat } from '@solus/contracts/pr-artifacts'
import type { AssetCreateUrlResult } from '@solus/contracts/rpc'
import type { WorkType } from '@solus/contracts/types'
import type { Actor } from '../../admission/actor'
import { createPageAssetUrl, writeAssetBytes } from '../assets/assets'
import { Work } from './work'


const LIGHT_THEME_CSS = sandboxThemeCss(false, (variable) => SOLUS_THEME_SNAPSHOT.light[variable])
const DARK_THEME_CSS = sandboxThemeCss(true, (variable) => SOLUS_THEME_SNAPSHOT.dark[variable])

const escapeScriptString = (value: string) => JSON.stringify(value).replace(/</g, '\\u003c')




const PHONE_BRIDGE = `<script>(function(){
  var d = document, s = d.createElement("style");
  var lightCss = ${escapeScriptString(LIGHT_THEME_CSS)};
  var darkCss = ${escapeScriptString(DARK_THEME_CSS)};
  s.id = "solus-phone-theme";
  s.textContent = "html{overflow:auto}";
  (d.head || d.documentElement).appendChild(s);
  function apply(appearance, variables){
    var isLight = appearance === "light";
    var base = d.getElementById("solus-artifact-theme");
    if (base) base.textContent = isLight ? lightCss : darkCss;
    if (!variables || typeof variables !== "object") return;
    var css = ":root{color-scheme:" + (isLight ? "light" : "dark") + ";";
    for (var k in variables) if (/^--[a-z0-9-]+$/.test(k)) css += k + ":" + String(variables[k]).replace(/[;{}<>]/g, "") + ";";
    s.textContent = css + "}html{overflow:auto}";
  }
  var m = /[#&]t3-theme=([^&]*)/.exec(location.hash);
  if (m) {
    try { var t = JSON.parse(decodeURIComponent(m[1])); apply(t && t.appearance, t && t.variables); } catch (e) {}
    try { history.replaceState(history.state, "", location.pathname + location.search); } catch (e) {}
  }
  window.addEventListener("message", function(e){
    var data = e.data, p = data && data.params;
    if (data && data.jsonrpc === "2.0" && data.method === "ui/notifications/host-context-changed" && p && p.styles) apply(p.theme, p.styles.variables);
  });
  if (parent !== window) return;
  d.addEventListener("click", function(e){
    var path = e.composedPath(), link = null;
    for (var i = 0; i < path.length && !link; i++) if (path[i] && path[i].matches && path[i].matches("a[href]")) link = path[i];
    if (!e.isTrusted || !link || link.getAttribute("href").charAt(0) === "#") return;
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener");
  }, true);
})();</script>`

const VIEWPORT_META = '<meta name="viewport" content="width=device-width, initial-scale=1">'
const HAS_VIEWPORT_META = /<meta\b[^>]*name\s*=\s*["']?viewport\b/i

export function artifactPageDocument(html: string): string {
  const viewport = HAS_VIEWPORT_META.test(html) ? '' : VIEWPORT_META
  return wrapSandboxDocument(viewport + PHONE_BRIDGE + html, LIGHT_THEME_CSS)
}

const START_SCRIPTS = `(function(starter){
  starter.remove();
  if (window.solusScriptsRan) return;
  var scripts = Array.from(document.querySelectorAll("script")), index = 0;
  (function next(){
    if (index === scripts.length) {
      document.dispatchEvent(new Event("DOMContentLoaded"));
      window.dispatchEvent(new Event("load"));
      return;
    }
    var inactive = scripts[index++], script = document.createElement("script");
    Array.from(inactive.attributes).forEach(function(attribute){ script.setAttribute(attribute.name, attribute.value); });
    script.textContent = inactive.textContent;
    if (inactive.src) script.onload = script.onerror = next;
    inactive.replaceWith(script);
    if (!inactive.src) next();
  })();
})(this)`

const SCRIPT_STARTER = `<script>window.solusScriptsRan=true</script><img hidden alt="" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" onload="${START_SCRIPTS.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">`

export function withScriptStarter(html: string): string {
  return /<script\b/i.test(html) ? html + SCRIPT_STARTER : html
}

export function publishedArtifactDocument(html: string): string {
  const viewport = HAS_VIEWPORT_META.test(html) ? '' : VIEWPORT_META
  return `<meta charset="utf-8">${viewport}<style>${LIGHT_THEME_CSS}@media (prefers-color-scheme:dark){${DARK_THEME_CSS}}html{overflow:auto}</style>${withScriptStarter(html)}`
}

const NETWORK_ELEMENT = /<(?:script|link|img|source|video|audio|iframe|embed|object)\b[^>]*?\b(?:src|href|data)\s*=\s*["']?((?:https?:)?\/\/[^"'\s>]+)/gi
const NETWORK_CSS = /(?:\burl\(\s*|@import\s+)["']?((?:https?:)?\/\/[^"')\s]+)/gi

export function networkResources(html: string): string[] {
  const addresses = [...html.matchAll(NETWORK_ELEMENT), ...html.matchAll(NETWORK_CSS)].map((match) => match[1]!)
  return [...new Set(addresses)].sort()
}

export interface WorkPullRequestArtifact {
  format: PrArtifactFormat
  body: string
  blockedResources: string[]
}

export function pullRequestArtifactOfWork(work: { type: WorkType; title: string; content: string }): WorkPullRequestArtifact {
  if (work.type === 'slides') throw new Error(`"${work.title}" is a slide deck. Publish an artifact or a document.`)
  if (!work.content.trim()) throw new Error(`"${work.title}" is empty.`)
  return work.type === 'artifact'
    ? { format: 'html', body: publishedArtifactDocument(work.content), blockedResources: networkResources(work.content) }
    : { format: 'markdown', body: work.content, blockedResources: [] }
}

async function artifactVersionBody(actor: Actor, workId: string, contentVersion: number): Promise<string | null> {
  const work = await Work.readableBy(actor, workId)
  if (work?.type !== 'artifact') return null
  if (work.contentVersion === contentVersion) return work.content
  const revision = (await work.revisions()).find((entry) => entry.sourceContentVersion === contentVersion)
  return revision ? (await work.revision(revision.revisionId)).content : null
}

export async function createArtifactPageUrl(actor: Actor, attachmentId: string): Promise<AssetCreateUrlResult | null> {
  const version = readArtifactPageAttachmentId(attachmentId)
  if (!version) return null
  const html = await artifactVersionBody(actor, version.workId, version.contentVersion)
  if (html === null) throw new Error('This artifact version is not on this host.')
  const stored = await writeAssetBytes(Buffer.from(artifactPageDocument(html)), 'html')
  return createPageAssetUrl(stored.id)
}
