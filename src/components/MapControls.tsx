import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { SOURCES } from '../../shared/dataStatus'
import { useI18n } from '../i18n/useI18n'
import { Notice } from '../ui/Banner'
import { cx } from '../lib/cx'
import { useStore } from '../store'
import dialogStyles from '../ui/InfoDialog.module.css'
import styles from './MapControls.module.css'
import { FeedbackButton } from './Feedback'
import { AutoThemeIcon, CheckIcon, CloseIcon, DarkIcon, InfoIcon, LightIcon, LocateIcon } from '../ui/Icons'
import { nextTheme } from '../lib/theme'
import { BUILT_AT, fetchDataStatus } from '../lib/dataStatus'
import { fmtDateTime } from '../lib/format'
import { STOPS_MIN_ZOOM, mapApi } from '../map/mapApi'
import { runsAsApp, useInstall } from '../lib/install'
import buttons from '../ui/Buttons.module.css'

/** Round map buttons: language switch, theme, my location, map credits and feedback. */
export function MapControls() {
  const { m, lang, setLang } = useI18n()
  const locate = useStore((s) => s.locate)
  const locating = useStore((s) => s.locating)
  // A line or route on the map draws its own stops at any zoom: then there is nothing to zoom in for.
  const zoomedOut = useStore((s) => s.zoomedOut && !s.overlay.routeStops.features.length)
  const vehiclesLoading = useStore((s) => s.overlay.vehiclesLoading)
  const theme = useStore((s) => s.theme)
  const setTheme = useStore((s) => s.setTheme)
  return (
    <>
      {(zoomedOut || vehiclesLoading) && (
        <div className={styles.hints} data-sheet-follow>
          {vehiclesLoading && (
            <div className={styles.hint} role="status">
              <span className={styles.spinner} aria-hidden="true" />
              {m.vehiclesLoading}
            </div>
          )}
          {zoomedOut && (
            <button
              type="button"
              className={cx(styles.hint, styles.hintAction)}
              onClick={() => mapApi.zoomTo(STOPS_MIN_ZOOM)}
            >
              {m.zoomForStops}
            </button>
          )}
        </div>
      )}
      <div className={styles.fabs} data-sheet-follow>
        <button
          className={cx(styles.fab, styles.locate)}
          type="button"
          aria-label={m.myLocation}
          title={m.myLocation}
          // GPS can take seconds: the button pulses until the fix comes, so the tap visibly did something.
          aria-busy={locating || undefined}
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
          {lang === 'he' ? 'עב' : 'EN'}
        </button>
        <MapCredits />
      </div>
    </>
  )
}

/** The "i" button and a small modal with the map's attribution (the tiles' provider and data sources). */

function MapCredits() {
  const { m, lang } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  // The data status is read only while the dialog is open, fresh each time it opens.
  const [opened, setOpened] = useState(false)
  const status = useQuery({
    queryKey: ['data-status'],
    queryFn: fetchDataStatus,
    enabled: opened,
    staleTime: 0,
    gcTime: 0,
  })
  const open = () => {
    setOpened(true)
    dialog.current?.showModal()
  }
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
        aria-label={m.mapCredits}
        onClose={() => setOpened(false)}
        // A click on the backdrop lands on the <dialog> itself; clicks on its content land on children.
        onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      >
        <div className={cx(dialogStyles.inner, styles.creditsBody)}>
          <button
            type="button"
            className={cx(dialogStyles.close, styles.creditsClose)}
            aria-label={m.close}
            onClick={() => dialog.current?.close()}
          >
            <CloseIcon />
          </button>
          {status.data ? (
            SOURCES.map((source) => {
              const s = status.data!.sources[source]
              return (
                <section key={source} className={styles.source}>
                  <h5>
                    {m.dataStatus.sources[source]}
                    <span className={cx(styles.result, s.result === 'failed' && styles.failed)}>
                      {m.dataStatus.results[s.result]}
                    </span>
                  </h5>
                  <p className={styles.sourceMeta}>
                    {m.dataStatus.lastCheck} {fmtDateTime(s.checked, lang)} · {m.dataStatus.lastNew}{' '}
                    {s.updated ? fmtDateTime(s.updated, lang) : m.dataStatus.never}
                  </p>
                </section>
              )
            })
          ) : (
            <p className={styles.dataNote}>{status.isError || status.isFetched ? m.dataStatus.unavailable : '…'}</p>
          )}
          <p className={styles.dataNote}>
            {m.dataStatus.schedule} · {m.dataStatus.live}
          </p>
          <p className={styles.dataNote}>
            {m.dataStatus.built} {fmtDateTime(BUILT_AT, lang)}
          </p>
          <InstallLine />
          <div className={styles.sources}>
            <p>
              <a href="https://openfreemap.org" target="_blank" rel="noopener">
                OpenFreeMap
              </a>{' '}
              <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">
                © OpenMapTiles
              </a>{' '}
              {m.mapDataFrom}{' '}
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

/**
 * "Install the app" in the info dialog, for anyone who closed the banner or removed the app and wants it back.
 * Where the browser offers installing, a button; elsewhere (iOS, or a browser that hasn't offered yet) the steps.
 */
function InstallLine() {
  const { m } = useI18n()
  const install = useInstall(true)
  if (runsAsApp()) return null
  return (
    <p className={styles.dataNote}>
      {install ? (
        <button type="button" className={buttons.text} onClick={install}>
          {m.installAppLong}
        </button>
      ) : (
        m.installHow
      )}
    </p>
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
    <Notice className={cx(styles.toast, !toast && styles.toastEmpty)} role="status">
      {toast?.ok ? <CheckIcon /> : null}
      {toast?.text(m)}
    </Notice>
  )
}
