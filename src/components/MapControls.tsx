import { useQuery } from '@tanstack/react-query'
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { SOURCES } from '../../shared/dataStatus'
import { useI18n } from '../i18n/useI18n'
import { Notice } from '../ui/Banner'
import { cx } from '../lib/cx'
import { useStore } from '../store'
import { DialogTrigger, Modal } from '../ui/Dialog'
import styles from './MapControls.module.css'
import { FeedbackButton } from './Feedback'
import {
  AutoThemeIcon,
  CheckIcon,
  DarkIcon,
  InfoIcon,
  IsraelFlagIcon,
  LightIcon,
  LocateIcon,
  UsFlagIcon,
} from '../ui/Icons'
import { nextTheme } from '../lib/theme'
import { BUILT_AT, fetchDataStatus } from '../lib/dataStatus'
import { fmtDateTime } from '../lib/format'
import { STOPS_MIN_ZOOM, mapApi } from '../map/mapApi'
import { runsAsApp, useInstall } from '../lib/install'
import { checkAndUpdate } from '../lib/pwa'
import buttons from '../ui/Buttons.module.css'
import { Button } from '../ui/Button'
import { Link } from './Link'
import { PayButton } from './PayButton'
import { useIsDesktop } from '../lib/sheetLayout'
import { UpdatePrompt } from './UpdatePrompt'

/** Round map buttons: language switch (the current language's flag, like the theme button shows the current theme), theme, my location, paying (phones), map credits and feedback. Above them, the map's pills and a new version's prompt. */
export function MapControls() {
  const { m, lang, setLang } = useI18n()
  const desktop = useIsDesktop()
  const locate = useStore((s) => s.locate)
  const locating = useStore((s) => s.locating)
  const navigate = useNavigate()
  const pathname = useRouterState({ select: (r) => r.location.pathname })
  // A line or route on the map draws its own stops at any zoom: then there is nothing to zoom in for.
  const zoomedOut = useStore((s) => s.zoomedOut && !s.overlay.routeStops.features.length)
  const vehiclesLoading = useStore((s) => s.overlay.vehiclesLoading)
  const theme = useStore((s) => s.theme)
  const setTheme = useStore((s) => s.setTheme)
  return (
    <>
      {/* Always there (empty, it shows nothing): a new version's prompt inside keeps its "Later" across map moves. */}
      <div className={styles.hints} data-sheet-follow>
        {vehiclesLoading && (
          <div className={styles.hint} role="status">
            <span className={styles.spinner} aria-hidden="true" />
            {m.vehiclesLoading}
          </div>
        )}
        {zoomedOut && (
          <Button className={cx(styles.hint, styles.hintAction)} onPress={() => mapApi.zoomTo(STOPS_MIN_ZOOM)}>
            {m.zoomForStops}
          </Button>
        )}
        <UpdatePrompt />
      </div>
      <div className={styles.fabs} data-sheet-follow>
        <Button
          haptic
          className={cx(styles.fab, styles.locate)}
          aria-label={m.myLocation}
          title={m.myLocation}
          // GPS can take seconds: the button pulses until the fix comes, so the tap visibly did something.
          aria-busy={locating || undefined}
          onPress={() => {
            locate(true)
            // The location view: a stop's screen gives way to home, with the stops nearest you (home also unpicks
            // the stop on the map, so it no longer keeps the focus).
            if (pathname.startsWith('/stop/')) void navigate({ to: '/' })
          }}
        >
          <LocateIcon />
        </Button>
        {desktop ? null : <PayButton className={styles.fab!} />}
        <Button
          haptic
          className={cx(styles.fab, styles.theme)}
          aria-label={m.themeAria(m.themes[theme])}
          title={m.themeAria(m.themes[theme])}
          onPress={() => setTheme(nextTheme(theme))}
        >
          {theme === 'light' ? <LightIcon /> : theme === 'dark' ? <DarkIcon /> : <AutoThemeIcon />}
        </Button>
        <FeedbackButton />
        <Button
          haptic
          className={cx(styles.fab, styles.lang)}
          aria-label={m.languageAria}
          title={m.language}
          onPress={() => setLang(lang === 'he' ? 'en' : 'he')}
        >
          {lang === 'he' ? <IsraelFlagIcon /> : <UsFlagIcon />}
        </Button>
        <InfoDialog />
      </div>
    </>
  )
}

/**
 * A docs link in the info dialog was followed. The docs are a page outside the app shell, so coming back (Back, or
 * the docs' own link home) mounts the app again: the dialog then opens again where the person left it.
 */
let reopenInfo = false
const leaveForDocs = () => {
  reopenInfo = true
}

/**
 * The "i" button and its dialog, in three titled parts: how fresh the scheduled data is (with a link to the docs on
 * how the live data works), this app's version with checking for updates and installing, and links to the docs,
 * and the credits.
 */
function InfoDialog() {
  const { m, lang } = useI18n()
  // The data status is read only while the dialog is open, fresh each time it opens.
  const [opened, setOpened] = useState(() => reopenInfo)
  useEffect(() => {
    reopenInfo = false
  }, [])
  const status = useQuery({
    queryKey: ['data-status'],
    queryFn: fetchDataStatus,
    enabled: opened,
    staleTime: 0,
    gcTime: 0,
  })
  return (
    <DialogTrigger isOpen={opened} onOpenChange={setOpened}>
      <Button
        haptic
        className={cx(styles.fab, styles.credits)}
        aria-label={m.info.title}
        title={m.info.title}
        aria-haspopup="dialog"
      >
        <InfoIcon />
      </Button>
      <Modal title={m.info.title} className={styles.infoBody}>
        <section className={styles.part} aria-labelledby="info-data">
          <h4 id="info-data">{m.info.data}</h4>
          {status.data ? (
            SOURCES.map((source) => {
              const s = status.data!.sources[source]
              return s ? (
                <div key={source} className={styles.source}>
                  <h5>
                    {m.dataStatus.sources[source]}
                    <span className={cx(styles.result, s.result === 'failed' && styles.failed)}>
                      {m.dataStatus.results[s.result]}
                    </span>
                  </h5>
                  <dl className={styles.facts}>
                    <dt>{m.dataStatus.lastCheck}</dt>
                    <dd>{fmtDateTime(s.checked, lang)}</dd>
                    <dt>{m.dataStatus.lastNew}</dt>
                    <dd>{s.updated ? fmtDateTime(s.updated, lang) : m.dataStatus.never}</dd>
                  </dl>
                </div>
              ) : null
            })
          ) : (
            <p className={styles.note}>{status.isError || status.isFetched ? m.dataStatus.unavailable : '…'}</p>
          )}
          <p className={styles.note}>
            {m.dataStatus.schedule} {m.dataStatus.live}{' '}
            <Link
              to="/docs/$"
              params={{ _splat: 'docs/HOW-IT-WORKS.md' }}
              hash="1-data-providers"
              className={styles.link}
              onPress={leaveForDocs}
            >
              {m.info.howItWorks}
            </Link>
          </p>
        </section>
        <section className={styles.part} aria-labelledby="info-app">
          <h4 id="info-app">{m.info.app}</h4>
          <dl className={styles.facts}>
            <dt>{m.info.version}</dt>
            <dd>{fmtDateTime(BUILT_AT, lang)}</dd>
            <dt>{m.info.docs}</dt>
            <dd>
              <Link to="/docs/$" params={{ _splat: '' }} onPress={leaveForDocs}>
                {m.info.allDocs}
              </Link>
            </dd>
          </dl>
          <AppActions />
        </section>
        <section className={styles.part} aria-labelledby="info-credits">
          <h4 id="info-credits">{m.info.credits}</h4>
          <dl className={styles.facts}>
            <dt>{m.info.transit}</dt>
            <dd className={styles.list}>
              <span>{m.info.mot}</span>
              <a href="https://open-bus-stride-api.hasadna.org.il/docs" target="_blank" rel="noopener">
                Open Bus Stride
              </a>
              <a href="https://curlbus.app" target="_blank" rel="noopener">
                curlbus
              </a>
            </dd>
            <dt>{m.info.map}</dt>
            <dd className={styles.list}>
              <a href="https://openfreemap.org" target="_blank" rel="noopener">
                OpenFreeMap
              </a>
              <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener" dir="ltr">
                © OpenMapTiles
              </a>
              <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">
                OpenStreetMap
              </a>
            </dd>
          </dl>
        </section>
      </Modal>
    </DialogTrigger>
  )
}

/**
 * "Check for updates" and "Install the app", as buttons at the row's start where the thumb reaches. Installing is
 * offered again for anyone who closed the banner or removed the app; where the browser can't install from a button
 * (iOS, or a browser that hasn't offered yet) the steps show instead.
 */
function AppActions() {
  const { m } = useI18n()
  const install = useInstall(true)
  const app = runsAsApp()
  return (
    <>
      <div className={styles.actions}>
        <Button className={buttons.secondary} onPress={() => void checkAndUpdate()}>
          {m.appUpdate.check}
        </Button>
        {!app && install && (
          <Button className={buttons.secondary} onPress={install}>
            {m.installAppLong}
          </Button>
        )}
      </div>
      {!app && !install && <p className={styles.note}>{m.installHow}</p>}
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
    <Notice className={cx(styles.toast, !toast && styles.toastEmpty)} role="status">
      {toast?.ok ? <CheckIcon /> : null}
      {toast?.text(m)}
    </Notice>
  )
}
