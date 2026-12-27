# Smart Line (future-bus)

Mobile-first Israeli public-transport app that ranks routes by what actually happens on the road. Hebrew (RTL) and English. See `README.md`, `docs/HOW-IT-WORKS.md`, `docs/DATA-PROVIDERS.md`.

## Answering

- Answer the owner very short: a few lines, no long reports. What changed, test result, anything blocked.
- Explanations of how a feature works go in the docs (`docs/HOW-IT-WORKS.md`, a README row), not in chat.

## Commands

- Data: `npm run data` (once, builds `public/data/`) · Dev: `npm run dev` (:5173) · Deploy: `npm run deploy`
- Typecheck: `npm run typecheck` · Lint: `npm run lint` (zero warnings) · Unused files, exports, deps: `npm run knip` (`knip.json`) · Format: `npm run fmt`
- Unit tests: `npm test` · E2E: `npm run e2e:critical` · Engine specs' recordings: `npm run e2e:record` (at a busy hour) · Everything: `npm run check`
- Cloud sessions: Playwright's pinned browser isn't installed; run with `PLAYWRIGHT_BROWSERS_PATH` pointing at a folder of links to `/opt/pw-browsers/*` plus `chromium_headless_shell-<pinned>` → the installed one. Recording: `E2E_DATA_ORIGIN=https://smart.scion-legible-tusk.workers.dev NODE_USE_ENV_PROXY=1`
- E2E clock is frozen at `NOW` (`e2e/fixtures.ts`): build fake times from `NOW`, never `Date.now()`
- Performance: `npm run e2e:perf` (replayed sources, one held back per scenario, with budgets) · `npm run e2e:perf:live` (real sources, timings only)

Don't run typecheck, lint and tests yourself before committing: the commit gate (`.claude/hooks/gate-commands.txt`) already runs them and blocks the commit if they fail, and the edit hook checks each file as you go. Run them by hand only to reproduce a failure the gate or hook reported, or for checks the gate doesn't cover (E2E). In the report, say the gate passed (or paste what failed). If a test fails, fix the code, not the test.

## Layout

- `src/`: React UI (`pages`, `components`, `ui`, `map`, `lib`, `store.ts`); UI strings live in `src/i18n/messages.tsx` in both languages
- UI layers, imports point down only (lint enforces it): `pages/<route>/` is one route (`XPage`, filling the sheet; map and search stay mounted) plus parts only it uses → `components/` is app parts used by 2+ pages → `ui/` is generic (no store, domain types, map, or `lib/` except `cx`). A part gaining a second page moves down to `components/`.
- The map comes first: it is a phone screen, and the sheet takes as little height as it can. Keep headers and rows compact: put small extras (an info "i", a count, an action) on an existing line rather than a line of their own, and don't add hint text, spacing or rows the screen can do without
- One-handed use: the phone is held and worked with one thumb. Put a row's actions at its start (after Back), where that thumb reaches, not its far end; keep the screen's main action low in the sheet; targets at least `--hit`. Popups (dialogs, pickers, menus, info bubbles) open from the bottom of the screen as a sheet, never as a bubble near the top A hover or pressed fill is padded around what it holds: text and icons never touch its edge
- Native app, not a web page: keep placement and behaviour consistent across screens, the same on phone and desktop (e.g. toasts always in one anchored spot, dismissed on navigation)
- One component library: react-aria-components for everything a person presses or picks. Buttons are `ui/Button` (`ToggleButton` for on/off), links `components/Link`, dialogs `ui/Dialog`, choices `ui/Segmented`; never a raw `<button>`, `<dialog>` or router `<Link>`. Pressed feedback is react-aria's `data-pressed`, painted once in `global.css`: no per-control press code. Heavier widgets (combobox, tabs, time field) stay lazy-loaded with their screen. Plain text inputs stay native
- Show each source's part as soon as it comes: one Operation per source (Stride, SIRI-SM, address search, our files), never one answer that waits for all of them; the screen merges what has come. A new part fed by a source gets a scenario in `e2e/engine/perf/` that holds the other sources back
- `src/engine/`: the Engine, run in the browser (Web Worker), asked through the Engine client `src/lib/engine.ts` with the Operations in `shared/engine.ts`; `worker/`: the Cloudflare Worker (geocoding, live arrivals, feedback); `shared/`: types used by all; `e2e/`: Playwright (answers the Operations with typed fakes over the network)
- `public/data/` and `data/` are generated and gitignored: never edit them

## Git

- Always commit and push straight to `main` when a task is done (`git push origin HEAD:main`), including in cloud sessions that start on a `claude/…` branch: the owner has authorised this. No pull requests unless asked.
- Commit and push finished bug fixes unless the user asks you to hold off.
- Several Claude sessions often share this working tree and its staging area, so commit only your own files: `git commit -m "…" -- <paths>` (commits just those paths, even if others staged more). For a `git mv`, list both the old and the new path.
- Never `git commit -a`, `git add -A` or `git add .`: they sweep up other sessions' half-done work. Check `git diff --stat -- <paths>` first.

## Claude hooks (`.claude/`)

- After every edit: `vp check --fix` (format + lint) on that file and only the tests related to it. Silent when green; fix whatever it reports.
- Before `git commit` / `gh pr create`: the gate in `.claude/hooks/gate-commands.txt` must pass. The hooks find the repo from the file or command's folder, so they work when a cloud session starts above the clone.
- Git pre-push hook (`.vite-hooks/pre-push`, installed by `npm install`): typecheck, lint and unit tests, as CI runs them. Nothing red reaches `main`: never push with `--no-verify`, merge commits included (they skip the commit gate, not pre-push).
- Blocked: generated output (`dist/`, `coverage/`, lockfile), `.env*`, and hard-coded credentials.
- Bug-fix task? `touch .claude/fix-mode` stops edits to test files (fix the code, not the test); `rm` it afterwards.
- `verifier` subagent (`.claude/agents/verifier.md`): ask it to check finished work in a fresh context.
