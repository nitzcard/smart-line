import { useI18n } from '../i18n/useI18n'
import { useFavorites, useIsFavorite } from '../lib/favorites'
import type { SavedLine } from '../lib/history'
import buttons from '../ui/Buttons.module.css'
import { StarIcon } from '../ui/Icons'
import { cx } from '../lib/cx'
import styles from './FavoriteButton.module.css'
import { ToggleButton } from '../ui/Button'

/** Stars or unstars one direction of a line (its own line_ref): starred ones show on Home by the nearest stop. */
export function FavoriteButton({ line }: { line: SavedLine }) {
  const { m } = useI18n()
  const on = useIsFavorite(line)
  return (
    <ToggleButton
      className={cx(buttons.icon, styles.star)}
      isSelected={on}
      aria-label={m.favoriteLine(line.name, line.to)}
      onChange={() => useFavorites.getState().toggle(line)}
    >
      <StarIcon />
    </ToggleButton>
  )
}
