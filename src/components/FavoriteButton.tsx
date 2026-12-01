import { useI18n } from '../i18n/useI18n'
import { useFavorites, useIsFavorite } from '../lib/favorites'
import type { SavedLine } from '../lib/history'
import buttons from '../ui/Buttons.module.css'
import { StarIcon } from '../ui/Icons'
import { cx } from '../lib/cx'
import styles from './FavoriteButton.module.css'

/** Stars or unstars one direction of a line (its own line_ref): starred ones show on Home by the nearest stop. */
export function FavoriteButton({ line, className }: { line: SavedLine; className?: string }) {
  const { m } = useI18n()
  const on = useIsFavorite(line)
  return (
    <button
      type="button"
      className={cx(buttons.icon, styles.star, className)}
      aria-pressed={on}
      aria-label={m.favoriteLine(line.name, line.to)}
      onClick={() => useFavorites.getState().toggle(line)}
    >
      <StarIcon on={on} />
    </button>
  )
}
