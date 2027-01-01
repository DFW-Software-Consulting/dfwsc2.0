import { realpathSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build, defineConfig, minify } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { prerender } from './scripts/prerender.mjs'

// public/ files are copied as written. theme-init.js is downloaded before every page paints,
// so ship it without its comments; `vite dev` and the tests keep using the source file.
async function minifyThemeInit(outDir) {
  const file = resolve(outDir, 'theme-init.js')
  const { code, errors } = await minify(file, await readFile(file, 'utf8'), { module: false })
  if (errors.length > 0) throw new Error(`theme-init.js: ${errors[0].message}`)
  await writeFile(file, code)
}

// After the client build: bundle src/entry-server.jsx for Node (`vite build --ssr`), then
// render the marketing routes to static HTML. Runs inside `vite build` so `npm run build`
// and the Dockerfile stay a single step.
function prerenderPlugin() {
  let config
  let buildFailed = false
  return {
    name: 'prerender',
    apply: 'build',
    configResolved(resolved) {
      config = resolved
    },
    buildEnd(error) {
      if (error) buildFailed = true
    },
    async closeBundle() {
      // closeBundle also runs after a failed build, and for the nested SSR build.
      if (buildFailed || config.build.ssr) return
      const clientDir = resolve(config.root, config.build.outDir)
      await minifyThemeInit(clientDir)
      const serverDir = resolve(config.root, 'build-ssr')
      await build({ build: { ssr: 'src/entry-server.jsx', outDir: serverDir } })
      await prerender({ clientDir, serverDir })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  envDir: '../',
  build: {
    outDir: 'build-dist',
    emptyOutDir: true,
    manifest: true, // read by the prerender step to link each page's CSS and JS chunks (removed after)
    // Without the polyfill, a browser that lacks <link rel=modulepreload> (Safari before 17)
    // just loads those chunks when they are imported. It is not worth its bytes on every page.
    modulePreload: { polyfill: false },
    chunkSizeWarningLimit: 560, // sized just above the lazy three.js chunk (~531 kB); other chunks still warn
  },
  // The prerender build (`vite build --ssr`) bundles everything, including CSS-importing
  // packages, so the prerender script can import it from plain Node.
  ssr: { noExternal: true },
  server: {
    host: '0.0.0.0',
    port: 5173,
    fs: {
      allow: [
        realpathSync(new URL('.', import.meta.url)),
        realpathSync(new URL('./node_modules', import.meta.url)),
      ],
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    prerenderPlugin(),
  ],
})
