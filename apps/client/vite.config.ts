import { dirname, resolve } from 'path'
import { createRequire } from 'module'
import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import tailwindcss from '@tailwindcss/vite'
import { solusIconSubset } from '../../scripts/vite-icon-collections'
import { lucideImports } from '../../scripts/vite-lucide-imports'
import { devServeRoots } from '../../scripts/vite-fs-allow'
import { watchFolders } from '../../scripts/vite-watch-folders'
import { workspaceStartupChunk, workspaceStartupPreloads } from '../../scripts/vite-workspace-preloads'
import { asyncEntryScript, bootSplash, nonBlockingStylesheets } from '../../scripts/vite-boot-splash'

const require = createRequire(import.meta.url)
const geistFontsDir = resolve(dirname(require.resolve('geist/font/sans')), 'fonts')
const packageSources = ['workspace-ui', 'contracts', 'client-core', 'document-model'].map((name) => resolve(__dirname, '../../packages', name, 'src'))

const HOST_PATHS = ['/ws', '/v1', '/health', '/api', '/artifact', '/auth', '/hooks', '/mcp', '/oauth', '/pair', '/runner', '/upload', '/voice', '/.well-known', '/apps/service']

// With SOLUS_DEV_HOST, the dev client serves the host from its own origin, as a built client
// does, so the host's loopback trust and the page's same-origin probe both hold.
function devHostProxy(target: string | undefined) {
  if (!target) return undefined
  return Object.fromEntries(HOST_PATHS.map((path) => [path, {
    target,
    ws: path === '/ws',
    bypass: (request: { headers: { accept?: string } }) => request.headers.accept?.includes('text/html') ? '/index.html' : undefined,
  }]))
}





export default defineConfig({
  root: resolve(__dirname),
  envDir: resolve(__dirname, '../..'),
  publicDir: resolve(__dirname, 'public'),
  resolve: {
    alias: {
      '@solus/workspace-ui': resolve(__dirname, '../../packages/workspace-ui/src'),
      '@solus/contracts': resolve(__dirname, '../../packages/contracts/src'),
      '@solus/client-core': resolve(__dirname, '../../packages/client-core/src'),
      '@solus/document-model': resolve(__dirname, '../../packages/document-model/src'),
      '@geist-fonts': geistFontsDir,
    },
    dedupe: ['prosemirror-model', 'prosemirror-view'],
  },
  worker: {
    format: 'es',
  },
  plugins: [solusIconSubset(), tailwindcss(), svelte(), lucideImports(), workspaceStartupPreloads(['/apps/client/src/App.svelte']), bootSplash(), nonBlockingStylesheets(), asyncEntryScript(), watchFolders(packageSources)],
  server: {
    host: '0.0.0.0',
    port: 5174,
    proxy: devHostProxy(process.env.SOLUS_DEV_HOST),
    warmup: {
      clientFiles: ['./src/main.ts', './src/App.svelte'],
    },
    fs: {
      allow: devServeRoots(resolve(__dirname, '../..')),
    },
  },
  build: {
    outDir: resolve(__dirname, '../../dist/client'),
    emptyOutDir: true,
    modulePreload: {
      resolveDependencies: (_filename, dependencies, context) => context.hostType === 'js' ? [] : dependencies,
    },
    chunkSizeWarningLimit: 13000,
    rollupOptions: {
      output: {
        manualChunks: workspaceStartupChunk(['/apps/client/src/App.svelte']),
        onlyExplicitManualChunks: true,
      },
    },
    reportCompressedSize: false,
  },
})
