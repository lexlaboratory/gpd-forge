import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'

// GPD Forge UI — Vite config. GPL-3.0-or-later.
// Independent entry points for the dashboard, gamepad overlay and desktop tray.

// The bundle's own version, burned in at build time from package.json (which VersionModelTests keeps
// equal to Directory.Build.props). This is what lets the About card compare the SHELL against the
// DAEMON: on 2026-08-28 a bundle older than the daemon it talked to cost an afternoon to identify,
// because nothing on screen could say which build was on screen. Read from disk rather than from
// process.env.npm_package_version, which is only set when the build runs through an npm script.
const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')) as { version: string }

// `vite preview` serves only the E2E suite. Its idle keep-alive sockets stay open for the run instead
// of Node's 5 s: on the dev handheld NEW loopback connects fail for seconds at a time whatever the suite
// does (tests/e2e/fixtures.ts, measured 2026-09-25), and a browser that reuses an open socket for the
// next page.goto never meets that window. The dev server and the production build are untouched.
const longKeepAlive: Plugin = {
  name: 'gpd-forge-preview-keep-alive',
  configurePreviewServer(server) {
    const http = server.httpServer as { keepAliveTimeout?: number }
    if (typeof http.keepAliveTimeout === 'number') http.keepAliveTimeout = 10 * 60_000
  },
}

const changelog=readFileSync(resolve(__dirname,'../CHANGELOG.md'),'utf8')
const released=changelog.split('\n').find(line=>line.startsWith('## ['+pkg.version+']'))?.match(/\d{4}-\d{2}-\d{2}/)?.[0]??''

export default defineConfig({
  define: { __FORGE_RELEASE__: JSON.stringify(released), __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [react(), longKeepAlive],
  // Rust build tools lock generated executables on Windows. Watching them can kill Vite.
  server: { port: 5188, strictPort: true, watch: { ignored: ['**/src-tauri/target/**'] } },
  preview: { port: 4173, strictPort: true },
  build: {
    outDir: 'dist',
    sourcemap: true,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        overlay: resolve(__dirname, 'overlay.html'),
        island: resolve(__dirname, 'island.html'),
        link: resolve(__dirname, 'link.html'),
        peek: resolve(__dirname, 'peek.html'),
        notice: resolve(__dirname, 'notice.html'),
        tray: resolve(__dirname, 'tray.html'),
      },
    },
  },
})
