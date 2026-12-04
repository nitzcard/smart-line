import { Marked } from 'marked'

/** Every Markdown file of the project (not dependencies, tool settings, build output or generated data), loaded when opened. */
const files = import.meta.glob<string>(
  ['/**/*.md', '!/node_modules/**', '!/.claude/**', '!/dist/**', '!/data/**', '!/public/data/**'],
  { query: '?raw', import: 'default' },
)

/** Paths without the leading slash, the root's files first. */
export const docPaths = Object.keys(files)
  .map((p) => p.slice(1))
  .toSorted((a, b) => Number(a.includes('/')) - Number(b.includes('/')) || a.localeCompare(b))

export const loadDoc = (path: string): Promise<string> | null => files[`/${path}`]?.() ?? null

/** A link inside `from` to another file, as a project path ('docs/a.md' + '../README.md#x' → 'README.md#x'). */
function resolveDoc(from: string, href: string) {
  const url = new URL(href, `http://doc/${from}`)
  return decodeURIComponent(url.pathname.slice(1))
}

/**
 * Markdown to HTML. A link to another .md file carries `data-doc` (the viewer opens it in place); other links open
 * as written, in a new tab; a link to a file that is not here becomes plain text. Our own files only.
 */
export function renderDoc(markdown: string, from: string): string {
  const marked = new Marked({
    renderer: {
      link({ href, title, tokens }) {
        const text = this.parser.parseInline(tokens)
        const t = title ? ` title="${title}"` : ''
        if (/^[a-z][a-z0-9+.-]*:/i.test(href))
          return `<a href="${href}"${t} target="_blank" rel="noreferrer">${text}</a>`
        const file = resolveDoc(from, href)
        if (!docPaths.includes(file)) return text
        return `<a href="/docs/${encodeURI(file)}" data-doc="${encodeURI(file)}"${t}>${text}</a>`
      },
    },
  })
  return marked.parse(markdown, { async: false })
}
