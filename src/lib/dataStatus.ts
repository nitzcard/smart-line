import type { DataStatus } from '../../shared/dataStatus'

/** When this build was made (vite.config.ts), i.e. when the site was deployed. */
export const BUILT_AT = __BUILT_AT__

/** The data job's status (public/data/status.json). Null when it can't be read; always fetched fresh. */
export async function fetchDataStatus(): Promise<DataStatus | null> {
  try {
    const res = await fetch('/data/status.json', { cache: 'no-cache' })
    return res.ok ? ((await res.json()) as DataStatus) : null
  } catch {
    return null
  }
}
