import { useEffect, useState } from 'react'
import { useI18n } from '../i18n/useI18n'
import { oldestWaiting, useEngineStatus } from '../lib/engineStatus'
import { Notice } from '../ui/Banner'
import styles from './SlowLoading.module.css'

/** After this long, a screen still waiting for its answer says what it's waiting for. */
export const SLOW_MS = 5000

/**
 * A notice in the sheet, under the screen's title, while a screen's answer takes more than 5 seconds: what's
 * loading, for how long, and which sources the Engine is still fetching from (Stride, curlbus, the app's files,
 * address search).
 */
export function SlowLoading() {
  const { m } = useI18n()
  const waiting = useEngineStatus((s) => s.waiting)
  const activity = useEngineStatus((s) => s.activity)
  const oldest = oldestWaiting(waiting)
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    if (!oldest) return // a stale clock reads as a negative age: hidden until the first tick
    const h = setInterval(() => setNow(performance.now()), 1000)
    return () => clearInterval(h)
  }, [oldest])

  const age = oldest ? now - oldest.since : 0
  const shown = oldest !== null && age >= SLOW_MS
  const sources = [...new Set(activity.map((f) => f.source))]
  return (
    <Notice className={styles.slow} role="status" hidden={!shown}>
      {shown ? (
        <>
          <p className={styles.head}>
            <span className={styles.spinner} aria-hidden="true" />
            <b>{m.slow.title(m.slow.what[oldest.op])}</b>
            <span className={styles.age} aria-hidden="true">
              {m.slow.seconds(Math.floor(age / 1000))}
            </span>
          </p>
          {sources.length ? (
            <>
              <p className={styles.sub}>{m.slow.waitingFor}</p>
              <ul className={styles.sources}>
                {sources.map((source) => (
                  <li key={source}>
                    <b>{m.slow.sources[source]}</b>
                    <ul>
                      {activity
                        .filter((f) => f.source === source)
                        .map((f) => (
                          <li key={f.topic}>
                            {m.slow.topics[f.topic]}: {m.slow.counts(f.running, f.queued)}
                          </li>
                        ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <p className={styles.sub}>{sources.includes('stride') ? m.slow.strideSlow : m.slow.working}</p>
        </>
      ) : null}
    </Notice>
  )
}
