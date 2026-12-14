import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, lazyPlugins, type Plugin } from 'vite-plus'
import { edgeDev } from './worker/dev.ts'

const WEB_PORT = Number(process.env.WEB_PORT ?? 5173)

/**
 * When the app's code last changed: the time of the commit being built. Not the build's own time: the site is
 * rebuilt every hour with fresh data, which would make the version (and the service worker) change hourly.
 */
function versionTime() {
  try {
    return execSync('git log -1 --format=%cI', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return new Date().toISOString()
  }
}

/** The latest commits, newest first, for the "What's new" list of an update prompt (changelog.json). */
function recentChanges() {
  try {
    const out = execSync('git log -40 --format=%cI%x09%s', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    return out
      .split('\n')
      .filter((line) => line && !line.includes('\tMerge '))
      .map((line) => {
        const [time = '', ...rest] = line.split('\t')
        return { time, text: rest.join('\t').replace(/\s*\(#\d+\)$/, '') }
      })
  } catch {
    return []
  }
}

/**
 * Fills public/sw.js in the built output: the list of every built file (the app shell) and a version that changes
 * whenever any of them does, so an installed app picks up a new build. The timetable under /data/ is not precached
 * (it is large and fetched network-first at run time).
 */
function precacheServiceWorker(): Plugin {
  let outDir = ''
  return {
    name: 'precache-service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      const swPath = path.join(outDir, 'sw.js')
      writeFileSync(path.join(outDir, 'changelog.json'), JSON.stringify(recentChanges()))
      const files = readdirSync(outDir, { recursive: true })
        .map((f) => f.toString().split(path.sep).join('/'))
        .filter((f) => statSync(path.join(outDir, f)).isFile())
        .filter((f) => f !== 'sw.js' && f !== 'changelog.json' && f !== '_headers' && !f.startsWith('data/'))
        .toSorted()
      const hash = createHash('sha256')
      for (const f of files) hash.update(f).update(readFileSync(path.join(outDir, f)))
      const version = hash.digest('hex').slice(0, 16)
      const precache = ['/', ...files.map((f) => `/${f}`)]

      const template = readFileSync(swPath, 'utf8')
      const filled = template
        .replace("const VERSION = 'dev'", `const VERSION = '${version}'`)
        .replace('const PRECACHE_URLS = []', `const PRECACHE_URLS = ${JSON.stringify(precache)}`)
      if (filled === template) throw new Error('precacheServiceWorker: public/sw.js placeholders not found')
      writeFileSync(swPath, filled)
    },
  }
}

/**
 * KaTeX's stylesheet names each font three times (woff2, woff, ttf), so the build emitted, and the service worker
 * precached, all three (~1.1 MB). Every browser the app runs on takes woff2: keep only that.
 */
function katexWoff2Only(): Plugin {
  return {
    name: 'katex-woff2-only',
    enforce: 'pre',
    transform(code, id) {
      if (!/katex[\\/]dist[\\/]katex(\.min)?\.css/.test(id)) return
      return code.replaceAll(/,url\([^)]+\.(?:woff|ttf)\) format\("(?:woff|truetype)"\)/g, '')
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  // The app version's time: the map's info dialog shows it (src/lib/dataStatus.ts).
  define: { __BUILT_AT__: JSON.stringify(versionTime() || new Date().toISOString()) },
  server: {
    port: WEB_PORT,
    strictPort: true,
  },
  build: {
    // MapLibre (~1 MB, 270 kB gzipped) is the bulk of the bundle and the first thing on screen.
    // Keep it in its own long-cached chunk instead of lazy-loading it.
    chunkSizeWarningLimit: 1100,
    rolldownOptions: {
      output: {
        codeSplitting: { groups: [{ name: 'maplibre', test: /node_modules[\\/]maplibre-gl/ }] },
      },
    },
  },
  fmt: {
    singleQuote: true,
    semi: false,
    printWidth: 120,
    ignorePatterns: [
      'dist',
      'coverage',
      'data',
      'public/data',
      '.claude',
      '.agents',
      'package-lock.json',
      'skills-lock.json',
    ],
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}', 'worker/**/*.test.ts'],
    restoreMocks: true,
    unstubGlobals: true,
  },
  lint: {
    plugins: ['react', 'typescript', 'oxc', 'unicorn', 'import', 'vitest'],
    categories: {
      correctness: 'error',
      suspicious: 'warn',
      perf: 'warn',
    },
    rules: {
      'react/rules-of-hooks': 'error',
      'react/exhaustive-deps': 'error',
      'react/only-export-components': ['warn', { allowConstantExport: true }],
      'react/jsx-key': 'error',
      'react/no-array-index-key': 'off',
      'react/react-in-jsx-scope': 'off',
      'typescript/no-explicit-any': 'error',
      'typescript/no-non-null-asserted-optional-chain': 'error',
      'typescript/consistent-type-imports': 'error',
      eqeqeq: ['error', 'smart'],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      'unicorn/no-array-reduce': 'off',
      'unicorn/prefer-add-event-listener': 'error',
      'unicorn/no-array-sort': 'error',
      'unicorn/no-array-reverse': 'error',
      'unicorn/consistent-function-scoping': 'off',
      'import/no-cycle': 'error',
      'import/no-unassigned-import': ['warn', { allow: ['**/*.css'] }],
      'no-await-in-loop': 'off',
      'oxc/no-map-spread': 'off',
      'no-underscore-dangle': 'off',
      'vite-plus/prefer-vite-plus-imports': 'error',
      // One component library (CLAUDE.md): presses and dialogs go through react-aria's, via ui/Button and ui/Dialog.
      'react/forbid-elements': [
        'error',
        {
          forbid: [
            { element: 'button', message: 'Use ui/Button (react-aria): one press behaviour and look everywhere.' },
            { element: 'dialog', message: 'Use ui/Dialog (react-aria Modal).' },
          ],
        },
      ],
    },
    // UI layers import downward only: pages/ → components/ → ui/ (see CLAUDE.md, Layout).
    overrides: [
      {
        files: ['src/ui/**'],
        rules: {
          'no-restricted-imports': [
            'error',
            {
              patterns: [
                {
                  group: ['**/store', '**/types', '**/engine/**', '**/map/**', '**/components/**', '**/pages/**'],
                  message:
                    'ui/ is generic: no app state, domain types, map, or app components. Move it to components/.',
                },
                {
                  group: ['**/lib/*', '!**/lib/cx'],
                  message: 'ui/ may use lib/cx only; app helpers in lib/ belong to components/ or pages/.',
                },
              ],
            },
          ],
        },
      },
      {
        files: ['src/components/**'],
        rules: {
          'no-restricted-imports': [
            'error',
            { patterns: [{ group: ['**/pages/**'], message: 'components/ must not import pages/.' }] },
          ],
        },
      },
    ],
    // Build scripts have their own conventions (console logging etc.).
    ignorePatterns: ['dist', 'coverage', 'data', 'public/data', 'scripts', '.claude', '.agents', 'node_modules'],
    jsPlugins: [{ name: 'vite-plus', specifier: 'vite-plus/oxlint-plugin' }],
  },
  plugins: lazyPlugins(() => [katexWoff2Only(), react(), edgeDev(), precacheServiceWorker()]),
})
