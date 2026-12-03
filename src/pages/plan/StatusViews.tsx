import { useEffect, useState, type ReactNode } from 'react'
import { BackLink } from '../../components/BackLink'
import { SheetBody, SheetHead, HeadRow } from '../../components/Sheet'
import { useI18n } from '../../i18n/useI18n'
import { useStore } from '../../store'
import { EngineError } from '../../lib/engine'
import buttons from '../../ui/Buttons.module.css'
import status from '../../ui/Status.module.css'

/**
 * While the plan Operation runs (8–40s cold): progress copy that moves on every few seconds. `subtitle` replaces
 * it while something comes before planning can start (the device's location).
 */
export function PlanningView({ back, subtitle }: { back?: ReactNode; subtitle?: string }) {
  const { m } = useI18n()
  const [stage, setStage] = useState(0)
  useEffect(() => {
    const h = setInterval(() => setStage((s) => Math.min(s + 1, m.planStages.length - 1)), 3500)
    return () => clearInterval(h)
  }, [m.planStages.length])
  return (
    <>
      <SheetHead>
        <HeadRow back={back ?? <BackLink to="/" />} title={m.planning} subtitle={subtitle ?? m.planStages[stage]} />
      </SheetHead>
      <SheetBody>
        <ul className={status.skelCards} aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <li key={i} className={status.skelCard}>
              <div className={status.skelRow}>
                <span className={status.skel} style={{ width: '38%', height: 14 }} />
                <span className={status.skel} style={{ width: 48, height: 14 }} />
              </div>
              <div className={status.skelRow}>
                <span className={status.skel} style={{ width: 34, height: 18 }} />
                <span className={status.skel} style={{ width: 34, height: 18 }} />
                <span className={status.skel} style={{ width: '22%', height: 10, marginInlineStart: 'auto' }} />
              </div>
            </li>
          ))}
        </ul>
      </SheetBody>
    </>
  )
}

export function PlanErrorView({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { m } = useI18n()
  const detail = error instanceof EngineError ? m.errorCause[error.code] : error instanceof Error ? error.message : ''
  return (
    <>
      <SheetHead>
        <HeadRow back={<BackLink to="/" />} title={m.planFailed} />
      </SheetHead>
      <SheetBody>
        <div className={status.empty}>
          {detail}
          {detail ? <br /> : null}
          <button className={buttons.text} type="button" onClick={onRetry}>
            {m.tryAgain}
          </button>
        </div>
      </SheetBody>
    </>
  )
}

/** The trip starts from "my location", and the device gave none: try again, or choose a start instead. */
export function NoLocationView() {
  const { m } = useI18n()
  return (
    <>
      <SheetHead>
        <HeadRow back={<BackLink to="/" />} title={m.noLocation} />
      </SheetHead>
      <SheetBody>
        <div className={status.empty} role="status">
          {m.noLocationHint}
          <br />
          <button className={buttons.text} type="button" onClick={() => useStore.getState().openSearch('from')}>
            {m.chooseStart}
          </button>
          <button className={buttons.text} type="button" onClick={() => useStore.getState().locate(false)}>
            {m.tryAgain}
          </button>
        </div>
      </SheetBody>
    </>
  )
}
