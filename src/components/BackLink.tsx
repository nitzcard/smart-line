import { useNavigate, type LinkProps } from '@tanstack/react-router'
import { Link } from './Link'
import { useI18n } from '../i18n/useI18n'
import { backToPreviousScreen } from '../lib/back'
import { cx } from '../lib/cx'
import buttons from '../ui/Buttons.module.css'
import { BackIcon } from '../ui/Icons'

/**
 * The one "Back" of every screen below home: an arrow at the start of the title row, always in the same
 * spot. It goes where the phone's back button goes, the screen the person came from (see `lib/back`); `to` is the
 * parent screen, for a screen opened from a link with nothing before it. A sideways trackpad swipe presses it
 * (see `useSwipeBack`); Escape instead clears the search and goes home (see `useEscapeReset`).
 */
export function BackLink(props: Pick<LinkProps, 'to' | 'params' | 'search'>) {
  const { m } = useI18n()
  const navigate = useNavigate()
  return (
    <Link
      {...props}
      className={cx(buttons.icon, buttons.back)}
      aria-label={m.back}
      data-back=""
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return // a new tab: the link's own
        e.preventDefault()
        backToPreviousScreen(() => void navigate({ ...props, replace: true } as Parameters<typeof navigate>[0]))
      }}
    >
      <BackIcon />
    </Link>
  )
}
