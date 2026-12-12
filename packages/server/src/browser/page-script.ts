
import type { BrowserSnapshotOptions } from '@solus/contracts/browser-types'
import { recordingGlideExpression } from './recording-overlay-script'

export const REF_ATTRIBUTE = 'data-solus-browser-ref'

export function refSelector(ref: string): string {
  const bare = ref.trim()
  return /^e\d+$/.test(bare) ? `[${REF_ATTRIBUTE}="${bare}"]` : ref
}

const DESCRIBE_ELEMENT = `function describeElement(el) {
    const id = el.id ? '#' + el.id : '';
    const className = typeof el.className === 'string' ? el.className.trim().split(/\\s+/)[0] : '';
    return (el.tagName.toLowerCase() + (id || (className ? '.' + className : ''))).slice(0, 60);
  }`

const COVERED_BY = `function coveredBy(el, rect) {
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    if (typeof document.elementFromPoint !== 'function') return '';
    if (x < 0 || y < 0 || !(x < window.innerWidth) || !(y < window.innerHeight)) return '';
    const hit = document.elementFromPoint(x, y);
    if (!hit || hit === el || el.contains(hit) || hit.contains(el)) return '';
    return describeElement(hit);
  }`

const VISIBLE_TEXT = `function visibleText(limit) {
    if (!document.body || typeof document.createTreeWalker !== 'function') return '';
    const walker = document.createTreeWalker(document.body, 4);
    const parts = [];
    let length = 0;
    let node;
    while (length < limit && (node = walker.nextNode())) {
      const value = node.nodeValue;
      const parent = node.parentElement;
      if (!parent || !value || !/\\S/.test(value)) continue;
      const rect = parent.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0 || rect.bottom < 0 || rect.top > window.innerHeight) continue;
      const style = window.getComputedStyle(parent);
      if (style.visibility === 'hidden') continue;
      const textSecurity = style.webkitTextSecurity || (style.getPropertyValue ? style.getPropertyValue('-webkit-text-security') : '');
      if (textSecurity && textSecurity !== 'none') continue;
      const text = value.replace(/\\s+/g, ' ').trim();
      parts.push(text);
      length += text.length + 3;
    }
    return parts.join(' · ').slice(0, limit).replace(/[\\uD800-\\uDBFF]$/, '');
  }`

const SNAPSHOT_WATCH = '__solusSnapshotWatch'

const SNAPSHOT_TEXT_LIMIT = 1000

export function elementSnapshotExpression({ maxElements = 120, screenshot, vitals }: BrowserSnapshotOptions): string {
  return `(() => {
  const REF = ${JSON.stringify(REF_ATTRIBUTE)};
  const MAX = ${Math.max(1, Math.trunc(maxElements))};
  const LONE_HALF = /[\\uD800-\\uDBFF]$/;
  ${DESCRIBE_ELEMENT}
  ${COVERED_BY}
  ${VISIBLE_TEXT}
  const SELECTOR = 'a[href], button, input, select, textarea, summary, [role], [tabindex], [data-testid], [contenteditable="true"]';
  const stale = new Set(document.querySelectorAll('[' + REF + ']'));
  const elements = [];
  const out = [];
  for (const el of document.querySelectorAll(SELECTOR)) {
    if (out.length >= MAX) break;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (rect.bottom < 0 || rect.top > window.innerHeight) continue;
    const style = window.getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none') continue;
    elements.push(el);
    stale.delete(el);
    const ref = 'e' + elements.length;
    const label = (
      el.getAttribute('aria-label') ||
      (el.getAttribute('aria-labelledby')
        ? (document.getElementById(el.getAttribute('aria-labelledby')) || {}).textContent
        : '') ||
      el.getAttribute('title') ||
      el.getAttribute('placeholder') ||
      (el.textContent || '')
    ).replace(/\\s+/g, ' ').trim().slice(0, 120).replace(LONE_HALF, '');
    const entry = {
      role: el.getAttribute('role') || el.tagName.toLowerCase(),
      label,
      rect: {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
      ref: '[' + REF + '="' + ref + '"]',
    };
    const identifier = el.getAttribute('data-testid') || el.id;
    if (identifier) entry.identifier = identifier;
    if (el.disabled) entry.disabled = true;
    const cover = coveredBy(el, rect);
    if (cover) entry.coveredBy = cover;
    const textSecurity = style.webkitTextSecurity || (style.getPropertyValue ? style.getPropertyValue('-webkit-text-security') : '');
    const isMasked = el.type === 'password' || (!!textSecurity && textSecurity !== 'none');
    if (typeof el.value === 'string' && el.value && !isMasked) entry.value = el.value.slice(0, 200).replace(LONE_HALF, '');
    const meta = el.__svelte_meta && el.__svelte_meta.loc;
    if (meta && meta.file) entry.source = { file: meta.file, line: meta.line || 0, column: meta.column || 0 };
    out.push(entry);
  }
  const text = visibleText(${SNAPSHOT_TEXT_LIMIT});
  for (const el of stale) el.removeAttribute(REF);
  for (let i = 0; i < elements.length; i++) {
    const ref = 'e' + (i + 1);
    if (elements[i].getAttribute(REF) !== ref) elements[i].setAttribute(REF, ref);
  }
  const prior = window.${SNAPSHOT_WATCH};
  if (prior) {
    prior.observer.disconnect();
    window.${SNAPSHOT_WATCH} = undefined;
  }
  let watching = false;
  if (${screenshot !== false} && typeof MutationObserver === 'function' && document.documentElement) {
    const watch = { changes: 0, observer: null };
    watch.observer = new MutationObserver((records) => { watch.changes += records.length; });
    watch.observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    window.${SNAPSHOT_WATCH} = watch;
    watching = true;
  }
  return JSON.stringify({
    title: document.title,
    url: location.href,
    loading: document.readyState === 'loading' || document.readyState === 'interactive',
    visibleText: text,
    ${vitals === false ? '' : `vitals: ${WEB_VITALS},`}
    watching,
    elements: out,
  });
})()`
}

export function snapshotChangesExpression(): string {
  return `(() => {
  const watch = window.${SNAPSHOT_WATCH};
  if (!watch) return JSON.stringify(null);
  watch.observer.disconnect();
  window.${SNAPSHOT_WATCH} = undefined;
  return JSON.stringify({ changes: watch.changes, url: location.href });
})()`
}

export function settleExpression(quietMs: number, timeoutMs: number): string {
  return `new Promise((resolve) => {
  ${VISIBLE_TEXT}
  const started = performance.now();
  let changedAt = started;
  const observer = typeof MutationObserver === 'function' && document.documentElement
    ? new MutationObserver(() => { changedAt = performance.now(); })
    : null;
  if (observer) observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  const finish = (settled) => {
    if (observer) observer.disconnect();
    resolve(JSON.stringify({
      settled,
      waitedMs: Math.round(performance.now() - started),
      loading: document.readyState !== 'complete',
      url: location.href,
      title: document.title,
      visibleText: visibleText(300),
    }));
  };
  const check = () => {
    const now = performance.now();
    if (document.readyState === 'complete' && now - changedAt >= ${Math.max(0, Math.trunc(quietMs))}) return finish(true);
    if (now - started >= ${Math.max(0, Math.trunc(timeoutMs))}) return finish(false);
    setTimeout(check, 100);
  };
  check();
})`
}

export function waitConditionExpression(conditions: {
  expression?: string
  text?: string
  selector?: string
  urlIncludes?: string
}): string {
  const checks: string[] = []
  if (conditions.text !== undefined) {
    checks.push(`(!!document.body && document.body.innerText.includes(${JSON.stringify(conditions.text)}))`)
  }
  if (conditions.selector !== undefined) {
    checks.push(`(() => {
    const el = document.querySelector(${JSON.stringify(conditions.selector)});
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  })()`)
  }
  if (conditions.urlIncludes !== undefined) checks.push(`location.href.includes(${JSON.stringify(conditions.urlIncludes)})`)
  if (conditions.expression !== undefined) {
    if (checks.length === 0) return conditions.expression
    checks.push(`!!(${conditions.expression})`)
  }
  return checks.join(' && ')
}

export function elementRectExpression(selector: string): string {
  return `(() => {
  ${DESCRIBE_ELEMENT}
  ${COVERED_BY}
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return JSON.stringify(null);
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return JSON.stringify(null);
  if (typeof el.focus === 'function') el.focus();
  const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  const cover = coveredBy(el, rect);
  if (cover) point.coveredBy = cover;
  return JSON.stringify(point);
})()`
}

export function visiblePointExpression(selector: string, scroll: boolean): string {
  return `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return JSON.stringify(null);
  if (${scroll}) el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const rect = el.getBoundingClientRect();
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  if (rect.width <= 0 || rect.height <= 0 || x < 0 || y < 0 || x > innerWidth || y > innerHeight) return JSON.stringify(null);
  return JSON.stringify({ x, y });
})()`
}

export function selectOptionsExpression(selector: string, values: string[]): string {
  return `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return JSON.stringify({ error: 'No element matches that ref.' });
  if (!(el instanceof HTMLSelectElement)) {
    return JSON.stringify({ error: 'That element is not a native <select>. Click a custom dropdown open, then click its option.' });
  }
  const wanted = ${JSON.stringify(values)};
  if (!el.multiple && wanted.length !== 1) return JSON.stringify({ error: 'This <select> takes exactly one option.' });
  const options = Array.prototype.slice.call(el.options);
  const byValue = new Map();
  const byLabel = new Map();
  if (wanted.length > 1) {
    for (const option of options) {
      const value = option.value;
      if (!byValue.has(value)) byValue.set(value, option);
    }
    if (wanted.some(value => !byValue.has(value))) {
      for (const option of options) {
        const label = option.label.trim();
        if (!byLabel.has(label)) byLabel.set(label, option);
      }
    }
  }
  const chosen = [];
  for (const value of wanted) {
    const option = wanted.length === 1
      ? options.find(o => o.value === value) ?? options.find(o => o.label.trim() === value.trim())
      : byValue.get(value) ?? byLabel.get(value.trim());
    if (!option) {
      const names = options.slice(0, 30).map((o) => o.label.trim()).join(', ');
      return JSON.stringify({ error: 'No option has the value or label ' + JSON.stringify(value) + '. Options: ' + names });
    }
    chosen.push(option);
  }
  const selected = new Set(chosen);
  for (const option of options) option.selected = selected.has(option);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return JSON.stringify({ selected: chosen.map((o) => o.label.trim()) });
})()`
}

export function fileInputExpression(selector: string): string {
  return `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return null;
  const isFileInput = (node) => node instanceof HTMLInputElement && node.type === 'file';
  if (isFileInput(el)) return el;
  if (el instanceof HTMLLabelElement && isFileInput(el.control)) return el.control;
  for (let node = el; node; node = node.parentElement) {
    const found = node.querySelector('input[type=file]');
    if (found) return found;
  }
  return null;
})()`
}

export function isHtmlDragSourceExpression(selector: string): string {
  return `(() => {
  for (let node = document.querySelector(${JSON.stringify(selector)}); node; node = node.parentElement) {
    if (node.draggable) return JSON.stringify(true);
  }
  return JSON.stringify(false);
})()`
}

export function htmlDragExpression(selector: string, to: { x: number; y: number }, recording = false): string {
  return `(${recording ? 'async ' : ''}() => {
  const source = document.querySelector(${JSON.stringify(selector)});
  const target = document.elementFromPoint(${to.x}, ${to.y});
  if (!source || !target) return JSON.stringify(false);
  const data = new DataTransfer();
  const rect = source.getBoundingClientRect();
  const fire = (node, type, x, y) => node.dispatchEvent(new DragEvent(type, {
    bubbles: true, cancelable: true, composed: true, dataTransfer: data, clientX: x, clientY: y,
  }));
  fire(source, 'dragstart', rect.x + rect.width / 2, rect.y + rect.height / 2);
  ${recording ? `await ${recordingGlideExpression(to)};` : ''}
  fire(target, 'dragenter', ${to.x}, ${to.y});
  const accepted = !fire(target, 'dragover', ${to.x}, ${to.y});
  if (accepted) fire(target, 'drop', ${to.x}, ${to.y});
  fire(source, 'dragend', ${to.x}, ${to.y});
  return JSON.stringify(accepted);
})()`
}

export function clearFieldExpression(selector: string): string {
  return `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return JSON.stringify(false);
  if ('value' in el) {
    el.value = '';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  } else if (el.isContentEditable) {
    el.textContent = '';
  }
  return JSON.stringify(true);
})()`
}

const WEB_VITALS = `(() => {
  const out = {};
  const nav = performance.getEntriesByType('navigation')[0];
  if (nav) {
    if (nav.responseStart > 0) out.ttfbMs = Math.round(nav.responseStart);
    if (nav.domContentLoadedEventEnd > 0) out.domContentLoadedMs = Math.round(nav.domContentLoadedEventEnd);
    if (nav.loadEventEnd > 0) out.loadMs = Math.round(nav.loadEventEnd);
  }
  const fcp = performance.getEntriesByName('first-contentful-paint')[0];
  if (fcp) out.fcpMs = Math.round(fcp.startTime);
  const lcp = performance.getEntriesByType('largest-contentful-paint');
  if (lcp.length) out.lcpMs = Math.round(lcp[lcp.length - 1].startTime);
  const shifts = performance.getEntriesByType('layout-shift');
  if (shifts.length) {
    let cls = 0;
    for (const shift of shifts) if (!shift.hadRecentInput) cls += shift.value;
    out.cls = Math.round(cls * 1000) / 1000;
  }
  return out;
})()`

export function guardedExpression(expression: string): string {
  return `(() => {
  try {
    return JSON.stringify({ ok: true, value: (${expression}) ?? null });
  } catch (err) {
    return JSON.stringify({ ok: false, message: String(err && err.message ? err.message : err) });
  }
})()`
}
