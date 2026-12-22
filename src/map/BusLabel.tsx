import { useQuery } from '@tanstack/react-query'
import type maplibregl from 'maplibre-gl'
import { type Map as MlMap } from 'maplibre-gl'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../i18n/useI18n'
import { lineName } from '../lib/labels'
import { queries } from '../lib/queries'
import { minutesLate } from '../lib/vehicles'
import type { Route, Vehicle } from '../types'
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

/**
 * The tapped bus's label: its line and whether it left on time, centred, over a small
 * table: when it really left, when it should have, the age of its position, and the bus's id, for reporting a problem. It follows
 * the bus: each refresh moves it and starts the age again. `open` puts a popup on the map (one at a time).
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
      <b>{route.mode === 'train' ? lineName(m, route.mode, route.short_name) : route.short_name}</b>
      {/* Its line is kept while the answer is on its way, so the label doesn't jump. */}
      {late != null || isLoading ? (
        <span className={late != null && late > 1 ? styles.vehicleLate : undefined}>
          {late == null ? '…' : m.rideLate(late)}
        </span>
      ) : null}
      <dl>
        {left || isLoading ? (
          <>
            <dt>{m.busLabel.left}</dt>
            <dd>{left ? time(left) : '…'}</dd>
          </>
        ) : null}
        {start ? (
          <>
            <dt>{m.busLabel.planned}</dt>
            <dd>{time(start)}</dd>
          </>
        ) : null}
        <dt>{m.busLabel.updated}</dt>
        <dd>
          <Age at={vehicle.recorded_at} />
        </dd>
        <dt>{m.busLabel.id}</dt>
        <dd className={styles.vehicleId}>{vehicle.vehicle_ref}</dd>
      </dl>
    </div>,
    el,
  )
}
