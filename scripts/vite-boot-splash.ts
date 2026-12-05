import type { Plugin } from 'vite'
import { BOOT_SPLASH_MARKUP, BOOT_SPLASH_STYLE } from '../packages/workspace-ui/src/lib/boot-splash'
import { DEFERRED_STYLESHEET_ATTRIBUTE } from '../apps/client/src/lib/page-styles'

const ROOT_ELEMENT = '<div id="root"></div>'

export function bootSplash(): Plugin {
  return {
    name: 'solus-boot-splash',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        if (!html.includes(ROOT_ELEMENT)) throw new Error(`index.html has no empty ${ROOT_ELEMENT} for the boot splash`)
        return html
          .replace('</head>', `<style>${BOOT_SPLASH_STYLE}</style></head>`)
          .replace(ROOT_ELEMENT, `<div id="root">${BOOT_SPLASH_MARKUP}</div>`)
      },
    },
  }
}

const STYLESHEET_LINK = /<link rel="stylesheet"([^>]*)>/g

export function nonBlockingStylesheets(): Plugin {
  return {
    name: 'solus-non-blocking-stylesheets',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        if (!html.includes('<link rel="stylesheet"')) throw new Error('index.html links no stylesheet to load without blocking')
        return html.replace(STYLESHEET_LINK, (_link, attributes: string) =>
          `<link rel="preload" as="style"${attributes} ${DEFERRED_STYLESHEET_ATTRIBUTE} onload="this.onload=null;this.rel='stylesheet'">`
          + `<noscript><link rel="stylesheet"${attributes}></noscript>`)
      },
    },
  }
}

const ENTRY_SCRIPT = /<script type="module" crossorigin src="([^"]+)"><\/script>/g

export function asyncEntryScript(): Plugin {
  return {
    name: 'solus-async-entry-script',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const entries = [...html.matchAll(ENTRY_SCRIPT)]
        if (entries.length !== 1) throw new Error(`index.html must have one module entry script, not ${entries.length}`)
        if (!html.includes('</body>')) throw new Error('index.html has no </body> for the entry script')
        const src = entries[0]![1]!
        return html
          .replace(ENTRY_SCRIPT, `<link rel="modulepreload" crossorigin href="${src}">`)
          .replace('</body>', `<script type="module" async crossorigin src="${src}"></script></body>`)
      },
    },
  }
}
