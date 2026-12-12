import { Marked } from 'marked'

/** Every Markdown file of the project (not dependencies, tool settings, build output or generated data), loaded when opened. */
const files = import.meta.glob<string>(
  ['/**/*.md', '!/node_modules/**', '!/.claude/**', '!/dist/**', '!/data/**', '!/public/data/**'],
  { query: '?raw', import: 'default' },
)

/** The docs' diagrams, drawn inline so they take the page's colours and theme (an SVG file only follows the device's). */
const diagrams = import.meta.glob<string>('/docs/**/*.svg', { query: '?raw', import: 'default', eager: true })

/** Paths without the leading slash, the root's files first. */
export const docPaths = Object.keys(files)
  .map((p) => p.slice(1))
  .toSorted((a, b) => Number(a.includes('/')) - Number(b.includes('/')) || a.localeCompare(b))

export const loadDoc = (path: string): Promise<string> | null => files[`/${path}`]?.() ?? null

/** A link inside `from` to another file, as a project path and its #heading ('docs/a.md' + '../README.md#x' → 'README.md', '#x'). */
function resolveDoc(from: string, href: string) {
  const url = new URL(href, `http://doc/${from}`)
  return { file: decodeURIComponent(url.pathname.slice(1)), hash: url.hash }
}

const entities: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" }

/** GitHub's id for a heading, so links written for GitHub (`#23-trip-planner-direct--one-transfer`) land here too. */
function headingId(html: string) {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|#39);/g, (e) => entities[e] ?? e)
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
    .replace(/ /g, '-')
}

/**
 * Markdown to HTML. Headings carry GitHub's ids. An image of one of our diagrams is drawn inline; other images show
 * their text. A link to another .md file carries `data-doc` (the viewer opens it
 * in place, at its #heading); a link to a heading of this file stays a plain #link; other links open as written, in
 * a new tab; a link to a file that is not here becomes plain text. Our own files only.
 */
export function renderDoc(markdown: string, from: string): string {
  const seen = new Map<string, number>()
  const marked = new Marked({
    renderer: {
      heading({ tokens, depth }) {
        const text = this.parser.parseInline(tokens)
        const base = headingId(text)
        const n = seen.get(base) ?? 0
        seen.set(base, n + 1)
        return `<h${depth} id="${n ? `${base}-${n}` : base}">${text}</h${depth}>\n`
      },
      image({ href, text }) {
        const svg = /^[a-z][a-z0-9+.-]*:/i.test(href) ? undefined : diagrams[`/${resolveDoc(from, href).file}`]
        return svg ? `<figure class="diagram">${svg}</figure>` : text
      },
      link({ href, title, tokens }) {
        const text = this.parser.parseInline(tokens)
        const t = title ? ` title="${title}"` : ''
        if (/^[a-z][a-z0-9+.-]*:/i.test(href))
          return `<a href="${href}"${t} target="_blank" rel="noreferrer">${text}</a>`
        if (href.startsWith('#')) return `<a href="${href}"${t}>${text}</a>`
        const { file, hash } = resolveDoc(from, href)
        if (!docPaths.includes(file)) return text
        return `<a href="/docs/${encodeURI(file)}${hash}" data-doc="${encodeURI(file)}" data-hash="${hash.slice(1)}"${t}>${text}</a>`
      },
    },
  })
  return marked.parse(markdown, { async: false })
}
