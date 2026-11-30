# Smart Line (future-bus)

Mobile-first Israeli public-transport app that ranks routes by what actually happens on the road. Hebrew (RTL) and English. See `README.md`, `docs/HOW-IT-WORKS.md`, `docs/DATA-PROVIDERS.md`.

## Commands

- Data: `npm run data` (once, builds `public/data/`) · Dev: `npm run dev` (:5173) · Deploy: `npm run deploy`
- Typecheck: `npm run typecheck` · Lint: `npm run lint` (zero warnings) · Format: `npm run fmt`
- Unit tests: `npm test` · E2E: `npm run e2e:critical` · Everything: `npm run check`

Run typecheck, lint and tests before reporting a task complete, and paste the output. If a test fails, fix the code, not the test.

## Layout

- `src/`: React UI (`components`, `views`, `map`, `lib`, `store.ts`); UI strings live in `src/i18n/messages.tsx` in both languages
- `src/engine/`: the app's API, run in the browser (Web Worker); `worker/`: the Cloudflare Worker (geocoding, curlbus, feedback); `shared/`: types used by all; `e2e/`: Playwright (answers the API with mocks over the network)
- `public/data/` and `data/` are generated and gitignored: never edit them

## Claude hooks (`.claude/`)

- After every edit: `vp check --fix` (format + lint) on that file and only the tests related to it. Silent when green; fix whatever it reports.
- Before `git commit` / `gh pr create`: the gate in `.claude/hooks/gate-commands.txt` must pass.
- Blocked: generated output (`dist/`, `coverage/`, lockfile), `.env*`, and hard-coded credentials.
- Bug-fix task? `touch .claude/fix-mode` stops edits to test files (fix the code, not the test); `rm` it afterwards.
- `verifier` subagent (`.claude/agents/verifier.md`): ask it to check finished work in a fresh context.
