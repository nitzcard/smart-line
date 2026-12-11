// Where the engine finds the static data files (the Edge's endpoints: shared/edge.ts). On the site's own origin,
// so relative URLs work from the page and from the engine's Web Worker.
import { fileTopic, tracked } from './activity.ts'

/** A file the nightly data job publishes under /data/. */
const dataUrl = (path: string) => `/data/${path}`

/** Fetches one of the /data/ files and reads it with `read`, counted as in flight until it's read. */
export const readData = <T>(path: string, read: (res: Response) => Promise<T>, init?: RequestInit): Promise<T> =>
  tracked('files', fileTopic(path), async () => read(await fetch(dataUrl(path), init)))
