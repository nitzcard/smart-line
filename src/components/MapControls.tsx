import { useEffect, useId, useRef } from 'react'
import { useI18n } from '../i18n/useI18n'
import { cx } from '../lib/cx'
import { useStore } from '../store'
import dialogStyles from '../ui/InfoDialog.module.css'
import styles from './MapControls.module.css'
import { FeedbackButton } from './Feedback'
import { AutoThemeIcon, CheckIcon, CloseIcon, DarkIcon, InfoIcon, LightIcon, LocateIcon } from '../ui/Icons'
import { nextTheme } from '../lib/theme'

/** Round map buttons: language switch, theme, my location, map credits and feedback. */
export function MapControls() {
  const { m, lang, setLang } = useI18n()
  const locate = useStore((s) => s.locate)
  const zoomedOut = useStore((s) => s.zoomedOut)
  const theme = useStore((s) => s.theme)
  const setTheme = useStore((s) => s.setTheme)
  return (
    <>
      {zoomedOut && (
        <div className={styles.zoomHint} role="status">
          {m.zoomForStops}
        </div>
      )}
      <div className={styles.fabs}>
        <button
          className={cx(styles.fab, styles.locate)}
          type="button"
          aria-label={m.myLocation}
          title={m.myLocation}
          onClick={() => locate(true)}
        >
          <LocateIcon />
        </button>
        <button
          className={cx(styles.fab, styles.theme)}
          type="button"
          aria-label={m.themeAria(m.themes[theme])}
          title={m.themeAria(m.themes[theme])}
          onClick={() => setTheme(nextTheme(theme))}
        >
          {theme === 'light' ? <LightIcon /> : theme === 'dark' ? <DarkIcon /> : <AutoThemeIcon />}
        </button>
        <FeedbackButton />
        <button
          className={cx(styles.fab, styles.lang)}
          type="button"
          lang={lang === 'he' ? 'en' : 'he'}
          aria-label={m.languageAria}
          title={m.language}
          onClick={() => setLang(lang === 'he' ? 'en' : 'he')}
        >
          {lang === 'he' ? 'EN' : 'עב'}
        </button>
        <MapCredits />
      </div>
    </>
  )
}

/** The "i" button and a small modal with the map's attribution (the tiles' provider and data sources). */

function MapCredits() {
  const { m } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const open = () => dialog.current?.showModal()
  return (
    <>
      <button
        type="button"
        className={cx(styles.fab, styles.credits)}
        aria-label={m.mapCredits}
        title={m.mapCredits}
        aria-haspopup="dialog"
        onClick={open}
      >
        <InfoIcon />
      </button>
      <dialog
        ref={dialog}
        className={dialogStyles.dialog}
        aria-labelledby={titleId}
        // A click on the backdrop lands on the <dialog> itself; clicks on its content land on children.
        onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      >
        <div className={dialogStyles.inner}>
          <div className={dialogStyles.head}>
            <h3 id={titleId} className={dialogStyles.title}>
              {m.mapCredits}
            </h3>
            <button
              type="button"
              className={dialogStyles.close}
              aria-label={m.close}
              onClick={() => dialog.current?.close()}
            >
              <CloseIcon />
            </button>
          </div>
          <div className={styles.sources}>
            <p>
              <a href="https://openfreemap.org" target="_blank" rel="noopener">
                OpenFreeMap
              </a>{' '}
              <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">
                © OpenMapTiles
              </a>{' '}
              Data from{' '}
              <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">
                OpenStreetMap
              </a>
            </p>
          </div>
        </div>
      </dialog>
    </>
  )
}

export function Toast() {
  const { m } = useI18n()
  const toast = useStore((s) => s.toast)
  useEffect(() => {
    if (!toast) return
    const h = setTimeout(() => useStore.setState({ toast: null }), 3500)
    return () => clearTimeout(h)
  }, [toast])
  return (
    <div className={cx(styles.toast, !toast && styles.toastEmpty)} role="status">
      {toast?.ok ? <CheckIcon /> : null}
      {toast?.text(m)}
    </div>
  )
}
