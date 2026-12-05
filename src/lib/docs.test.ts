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
})
