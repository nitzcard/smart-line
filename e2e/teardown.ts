// Remove this run's build folder (see playwright.config.ts); test-results/ is kept for failure traces.
import { rm } from 'node:fs/promises'

export default async function teardown() {
  const dir = process.env.E2E_BUILD_DIR
  if (dir?.startsWith('node_modules/.e2e/')) await rm(dir, { recursive: true, force: true })
}
