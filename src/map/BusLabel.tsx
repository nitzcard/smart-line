import { useQuery } from '@tanstack/react-query'
import type * as maplibregl from 'maplibre-gl'
import { type Map as MlMap } from 'maplibre-gl'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../i18n/useI18n'
import { lineName } from '../lib/labels'
import { queries } from '../lib/queries'
import { minutesLate } from '../lib/vehicles'
import type { Route, Vehicle } from '../types'
import { Button } from '../ui/Button'
import { CopyIcon, TickIcon } from '../ui/Icons'
import styles from './MapView.module.css'

/** How long ago the bus was there, counting on while the label is open. */
function Age({ at }: { at: string }) {
  const { m } = useI18n()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const h = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(h)
  }, [])
  return m.ago(Math.max(0, Math.floor((now - +new Date(at)) / 1000)))
}

/** The bus's id (MOT's vehicle number), for reporting a problem with it: a press copies it. */
function BusId({ id }: { id: string }) {
  const { m } = useI18n()
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const h = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(h)
  }, [copied])
  return (
    <Button
      className={styles.vehicleId}
      aria-label={m.busLabel.copy(id)}
      onPress={() =>
        void navigator.clipboard.writeText(id).then(
          () => setCopied(true),
          () => {},
        )
      }
    >
      <span>{copied ? m.busLabel.copied : `${m.busLabel.id} ${id}`}</span>
      {copied ? <TickIcon /> : <CopyIcon />}
    </Button>
  )
}

/**
 * The tapped bus's label: its line and id in the title, when it really left beside when it should have, whether that
 * was on time, and the age of its position. It follows the bus: each refresh moves it and starts the age again.
 * `open` puts a popup on the map (one at a time).
 */
export function BusLabel({
  map,
  route,
  vehicle,
  open,
  onClose,
}: {
  map: MlMap
  route: Route
  vehicle: Vehicle
  open: (map: MlMap, at: maplibregl.LngLatLike, el: HTMLElement, offset: number) => maplibregl.Popup
  onClose: () => void
}) {
  const { m, time } = useI18n()
  const start = vehicle.scheduled_start
  const { data: left, isLoading } = useQuery(queries.rideDeparted(route, vehicle))
  const late = start && left ? minutesLate(start, left) : null
  const [el] = useState(() => document.createElement('div'))
  const pop = useRef<maplibregl.Popup | null>(null)
  const show = useEffectEvent(() => open(map, [vehicle.lon, vehicle.lat], el, 16))
  const closed = useEffectEvent(onClose)
  useEffect(() => {
    const p = show()
    const off = () => closed()
    p.on('close', off)
    pop.current = p
    return () => {
      p.off('close', off)
      p.remove()
    }
  }, [])
  useEffect(() => {
    pop.current?.setLngLat([vehicle.lon, vehicle.lat])
  }, [vehicle.lon, vehicle.lat])
  return createPortal(
    <div className={styles.vehicleInfo}>
      <header>
        <b>{route.mode === 'train' ? lineName(m, route.mode, route.short_name) : route.short_name}</b>
        <BusId id={vehicle.vehicle_ref} />
      </header>
      {start ? (
        <dl>
          {left || isLoading ? (
            <div>
              <dt>{m.busLabel.left}</dt>
              <dd>{left ? time(left) : '…'}</dd>
            </div>
          ) : null}
          <div>
            <dt>{m.busLabel.planned}</dt>
            <dd>{time(start)}</dd>
          </div>
        </dl>
      ) : null}
      {/* Its line is kept while the answer is on its way, so the label doesn't jump. */}
      {late != null || isLoading ? (
        <span className={late == null ? undefined : late > 1 ? styles.vehicleLate : styles.vehicleOnTime}>
          {late == null ? '\u00a0' : m.rideLate(late)}
        </span>
      ) : null}
      <small>
        {m.busLabel.updated} <Age at={vehicle.recorded_at} />
      </small>
    </div>,
    el,
  )
}
