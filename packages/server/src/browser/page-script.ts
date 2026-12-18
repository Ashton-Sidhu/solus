
import type { BrowserSnapshotOptions } from '@solus/contracts/browser-types'

export const REF_ATTRIBUTE = 'data-solus-browser-ref'

const VISIBLE_TEXT = `function visibleText(limit, position) {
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
      if (position && text.length > limit && (rect.top < 0 || rect.bottom > innerHeight)) {
        const range = document.createRange();
        const boundary = (y) => {
          let low = 0, high = value.length;
          while (low < high) {
            const mid = Math.floor((low + high) / 2);
            range.setStart(node, mid);
            range.setEnd(node, mid + 1);
            if (range.getBoundingClientRect().bottom <= y) low = mid + 1;
            else high = mid;
          }
          return value.slice(0, low).replace(/\\s+/g, ' ').trim().length;
        };
        const start = rect.top < 0 ? boundary(0) : 0;
        const end = rect.bottom > innerHeight ? boundary(innerHeight) : text.length;
        if (end <= start) continue;
        position.range = { prefix: length, start: length + start, end: length + end };
      }
      parts.push(text);
      length += text.length + 3;
    }
    return parts.join(' · ');
  }`

const SNAPSHOT_WATCH = '__solusSnapshotWatch'
const VITALS_WATCH = '__solusVitalsWatch'

export const SNAPSHOT_TEXT_LIMIT = 8000

export function elementSnapshotExpression({ screenshot, vitals }: BrowserSnapshotOptions, watchId = 0): string {
  return `(() => {
  ${VISIBLE_TEXT}
  const position = {};
  const text = visibleText(${SNAPSHOT_TEXT_LIMIT}, position);
  const prior = window.${SNAPSHOT_WATCH};
  if (prior) {
    prior.observer.disconnect();
    window.${SNAPSHOT_WATCH} = undefined;
  }
  let watching = false;
  if (${screenshot !== false} && typeof MutationObserver === 'function' && document.documentElement) {
    const watch = { id: ${watchId}, changes: 0, observer: null };
    watch.observer = new MutationObserver((records) => { watch.changes += records.length; });
    watch.observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    window.${SNAPSHOT_WATCH} = watch;
    watching = true;
  }
  ${vitals === false ? `performance.${VITALS_WATCH}?.stop();` : ''}
  return JSON.stringify({
    title: document.title,
    url: location.href,
    loading: document.readyState === 'loading' || document.readyState === 'interactive',
    visibleText: text,
    textRange: position.range,
    ${vitals === false ? '' : `vitals: ${WEB_VITALS},`}
    watching,
  });
})()`
}

export function snapshotChangesExpression(watchId = 0): string {
  return `(() => {
  const watch = window.${SNAPSHOT_WATCH};
  if (!watch || watch.id !== ${watchId}) return JSON.stringify(null);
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
      visibleText: visibleText(300).slice(0, 300).replace(/[\\uD800-\\uDBFF]$/, ''),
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
  if (typeof PerformanceObserver !== 'function') return out;
  let watch = performance.${VITALS_WATCH};
  if (!watch) {
    const supported = PerformanceObserver.supportedEntryTypes;
    const types = ['largest-contentful-paint', 'layout-shift'].filter(type => supported?.includes(type));
    if (!types.length) return out;
    let lcp;
    let cls = 0;
    let sessionStart;
    let lastShift;
    let sessionScore = 0;
    const record = (entries) => {
      for (const entry of entries) {
        const time = entry.startTime;
        if (entry.entryType === 'largest-contentful-paint') {
          lcp = time;
        } else if (!entry.hadRecentInput) {
          if (sessionStart === undefined || time - lastShift >= 1000 || time - sessionStart >= 5000) {
            sessionStart = time;
            sessionScore = 0;
          }
          lastShift = time;
          sessionScore += entry.value;
          cls = Math.max(cls, sessionScore);
        }
      }
    };
    let observer;
    try {
      observer = new PerformanceObserver(list => record(list.getEntries()));
      for (const type of types) observer.observe({ type, buffered: true });
    } catch {
      observer?.disconnect();
      return out;
    }
    const stop = () => {
      observer.disconnect();
      window.removeEventListener('pagehide', stop);
      delete performance.${VITALS_WATCH};
    };
    window.addEventListener('pagehide', stop);
    watch = {
      stop,
      read(result) {
        record(observer.takeRecords());
        if (lcp !== undefined) result.lcpMs = Math.round(lcp);
        if (types.includes('layout-shift')) result.cls = Math.round(cls * 1000) / 1000;
      },
    };
    performance.${VITALS_WATCH} = watch;
  }
  watch.read(out);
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
