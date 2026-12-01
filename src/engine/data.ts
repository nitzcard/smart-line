// Where the engine finds the static data files and the few endpoints that stay on a server (worker/).
// Both are on the site's own origin, so relative URLs work from the page and from the engine's Web Worker.
import { fileTopic, tracked } from './activity.ts'

/** A file the nightly data job publishes under /data/. */
export const dataUrl = (path: string) => `/data/${path}`

/** One of the Cloudflare Worker's endpoints (worker/index.ts): geocoding, live ETAs, feedback. */
export const edgeUrl = (path: string) => `/api/${path}`

/** Fetches one of the /data/ files and reads it with `read`, counted as in flight until it's read. */
export const readData = <T>(path: string, read: (res: Response) => Promise<T>, init?: RequestInit): Promise<T> =>
  tracked('files', fileTopic(path), async () => read(await fetch(dataUrl(path), init)))
