import { Link, type LinkProps } from '@tanstack/react-router'
import { useI18n } from '../i18n/useI18n'
import { cx } from '../lib/cx'
import buttons from './Buttons.module.css'
import { BackIcon } from './Icons'

/**
 * The one "Back" of every screen below home: an arrow at the start of the title row, always in the same
 * spot. A sideways trackpad swipe presses it (see `useSwipeBack`); Escape instead clears the search and goes
 * home (see `useEscapeReset`).
 */
export function BackLink(props: Pick<LinkProps, 'to' | 'params' | 'search'>) {
  const { m } = useI18n()
  return (
    <Link {...props} className={cx(buttons.icon, buttons.back)} aria-label={m.back} data-back="">
      <BackIcon />
    </Link>
  )
}
