import { describe, expect, it } from 'vite-plus/test'
import { docPaths, renderDoc } from './docs'

describe('docs', () => {
  it('lists the project Markdown files, not tool settings', () => {
    expect(docPaths).toContain('README.md')
    expect(docPaths).toContain('docs/HOW-IT-WORKS.md')
    expect(docPaths.some((p) => p.startsWith('.claude/') || p.startsWith('node_modules/'))).toBe(false)
  })

  it('keeps links to other files inside the viewer and opens outside links in a new tab', () => {
    expect(renderDoc('[g](../GLOSSARY.md#x)', 'docs/HOW-IT-WORKS.md')).toContain('data-doc="GLOSSARY.md"')
    expect(renderDoc('[w](https://example.com)', 'README.md')).toContain('target="_blank"')
    expect(renderDoc('[gone](nope.md)', 'README.md')).not.toContain('<a')
  })

  it('gives headings GitHub ids and keeps a link to a heading', () => {
    expect(renderDoc('### 2.3 Trip planner (direct + one transfer)', 'x.md')).toContain(
      'id="23-trip-planner-direct--one-transfer"',
    )
    expect(renderDoc('# A\n# A', 'x.md')).toContain('id="a-1"')
    expect(renderDoc('[x](../README.md#setup)', 'docs/A.md')).toContain('href="/docs/README.md#setup"')
    expect(renderDoc('[x](#top)', 'README.md')).toContain('href="#top"')
  })

  it('draws our diagrams inline', () => {
    expect(renderDoc('![steps](diagrams/ranking-steps.svg)', 'docs/RANKING-ELI5.md')).toContain('<svg')
    expect(renderDoc('![gone](diagrams/nope.svg)', 'docs/RANKING-ELI5.md')).not.toContain('<svg')
  })
})
