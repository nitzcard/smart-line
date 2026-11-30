// Where the engine finds the static data files and the few endpoints that stay on a server (worker/).
// Both are on the site's own origin, so relative URLs work from the page and from the engine's Web Worker.

/** A file the nightly data job publishes under /data/. */
export const dataUrl = (path: string) => `/data/${path}`

/** One of the Cloudflare Worker's endpoints (worker/index.ts): geocoding, live ETAs, feedback. */
export const edgeUrl = (path: string) => `/api/${path}`

/** Paths the Cloudflare Worker answers itself: the page calls them over the network, not through the engine. */
export const EDGE_PATHS = new Set(['/api/reverse', '/api/feedback'])
