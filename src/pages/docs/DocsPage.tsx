import { useLocation, useNavigate, useParams } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { Link } from '../../components/Link'
import { useI18n } from '../../i18n/useI18n'
import { docPaths, loadDoc, renderDoc } from '../../lib/docs'
import { useApplyTheme } from '../../lib/theme'
import { BackIcon } from '../../ui/Icons'
import styles from './DocsPage.module.css'

export function DocsRoute() {
  return <DocsPage path={decodeURI(useParams({ from: '/docs/$' })._splat ?? '')} />
}

/**
 * Opened from the info dialog. A page of its own, without the map and the sheet: `/docs` lists the project's Markdown
 * files, `/docs/<path>` reads one, `/docs/<path>#heading` opens it at that heading. The bar on top goes back to the
 * app and to the list.
 */
export function DocsPage({ path }: { path: string }) {
  const { m } = useI18n()
  useApplyTheme() // the app shell does it everywhere else
  const navigate = useNavigate()
  const hash = useLocation({ select: (l) => l.hash })
  const page = useRef<HTMLDivElement>(null)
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

  useEffect(() => {
    const was = document.title
    document.title = `${known ? path : 'Docs'} · ${m.appName}`
    return () => {
      document.title = was
    }
  }, [path, known, m.appName])

  // A new file opens at its top, or at its #heading once its text is in.
  useEffect(() => {
    const target = hash && html ? document.getElementById(decodeURIComponent(hash)) : null
    if (target) target.scrollIntoView()
    else page.current?.scrollTo(0, 0)
  }, [hash, html])

  return (
    <div ref={page} className={styles.page} dir="ltr">
      <header className={styles.bar}>
        <nav className={styles.crumbs} aria-label="Docs">
          <Link to="/" className={styles.crumb}>
            <BackIcon />
            <span dir="auto">{m.appName}</span>
          </Link>
          <span aria-hidden>/</span>
          {known ? (
            <>
              <Link to="/docs/$" params={{ _splat: '' }} className={styles.crumb}>
                Docs
              </Link>
              <span aria-hidden>/</span>
              <h1 className={styles.here}>{path}</h1>
            </>
          ) : (
            <h1 className={styles.here}>Docs</h1>
          )}
        </nav>
      </header>
      <main className={styles.main}>
        {known ? (
          // Our own Markdown files, bundled with the app: not user input.
          // oxlint-disable-next-line react/no-danger
          <article
            className={styles.doc}
            dangerouslySetInnerHTML={{ __html: html }}
            onClick={(e) => {
              const a = (e.target as HTMLElement).closest<HTMLElement>('a[data-doc]')
              if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
              e.preventDefault()
              void navigate({
                to: '/docs/$',
                params: { _splat: decodeURI(a.dataset.doc ?? '') },
                hash: a.dataset.hash || undefined,
              })
            }}
          />
        ) : (
          <ul className={styles.list}>
            {docPaths.map((p) => (
              <li key={p}>
                <Link to="/docs/$" params={{ _splat: p }} className={styles.item}>
                  {p}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  )
}
