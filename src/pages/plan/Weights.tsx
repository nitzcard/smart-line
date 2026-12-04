import { DEFAULT_WEIGHTS, type Weights } from '../../../shared/ranking'
import { useI18n } from '../../i18n/useI18n'
import buttons from '../../ui/Buttons.module.css'
import { useStore } from '../../store'
import styles from './PlanPage.module.css'
import { Button } from '../../ui/Button'

const KEYS = [
  'badDay',
  'transfer',
  'walk',
  'safeHeadwayMin',
  'direct',
  'directMaxMin',
] as const satisfies readonly (keyof Weights)[]

/** The ranking's weights as plain number fields: a change re-ranks the list at once and is kept in the browser. */
export function WeightsForm() {
  const { m } = useI18n()
  const weights = useStore((s) => s.weights)
  const setWeights = useStore((s) => s.setWeights)
  const changed = KEYS.some((k) => weights[k] !== DEFAULT_WEIGHTS[k])
  return (
    <fieldset className={styles.weights}>
      <legend>{m.weights.head}</legend>
      {KEYS.map((k) => (
        <label key={k} className={styles.weight}>
          <span>{m.weights[k]}</span>
          <input
            type="number"
            inputMode="decimal"
            min={0}
            max={100}
            step={k === 'badDay' || k === 'direct' || k === 'walk' ? 0.05 : 1}
            value={weights[k]}
            onChange={(e) => {
              const v = e.currentTarget.valueAsNumber
              if (Number.isFinite(v) && v >= 0 && v <= 100) setWeights({ ...weights, [k]: v })
            }}
          />
        </label>
      ))}
      {changed ? (
        <Button className={buttons.pill} onPress={() => setWeights(null)}>
          {m.weights.reset}
        </Button>
      ) : null}
    </fieldset>
  )
}
