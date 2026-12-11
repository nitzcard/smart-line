import { useNavigate, useParams } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { BackLink } from '../../components/BackLink'
import { Link } from '../../components/Link'
import { HeadRow, SheetBody, SheetHead } from '../../components/Sheet'
import { docPaths, loadDoc, renderDoc } from '../../lib/docs'
import rows from '../../ui/Rows.module.css'
import styles from './DocsPage.module.css'

export function DocsRoute() {
  return <DocsPage path={decodeURI(useParams({ from: '/docs/$' })._splat ?? '')} />
}

/** Hidden: nothing links here. `/docs` lists the project's Markdown files, `/docs/<path>` reads one. */
export function DocsPage({ path }: { path: string }) {
  const navigate = useNavigate()
  const [loaded, setLoaded] = useState<{ path: string; html: string } | null>(null)
  const known = docPaths.includes(path)
  const html = loaded?.path === path ? loaded.html : ''

  useEffect(() => {
    if (!known) return
    let current = true
    loadDoc(path)
      ?.then((md) => current && setLoaded({ path, html: renderDoc(md, path) }))
      .catch(() => current && setLoaded({ path, html: '' }))
    return () => {
      current = false
    }
  }, [path, known])

  return (
    <>
      <SheetHead>
        <HeadRow
          back={<BackLink to={known ? '/docs/$' : '/'} params={{ _splat: '' }} />}
          title={known ? path : 'Docs'}
        />
      </SheetHead>
      <SheetBody>
        {known ? (
          // Our own Markdown files, bundled with the app: not user input.
          // oxlint-disable-next-line react/no-danger
          <article
            className={styles.doc}
            dir="ltr"
            dangerouslySetInnerHTML={{ __html: html }}
            onClick={(e) => {
              const a = (e.target as HTMLElement).closest<HTMLElement>('a[data-doc]')
              if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
              e.preventDefault()
              void navigate({ to: '/docs/$', params: { _splat: decodeURI(a.dataset.doc ?? '') } })
            }}
          />
        ) : (
          <ul className={styles.list} dir="ltr">
            {docPaths.map((p) => (
              <li key={p}>
                <Link to="/docs/$" params={{ _splat: p }} className={rows.row}>
                  {p}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </SheetBody>
    </>
  )
}
