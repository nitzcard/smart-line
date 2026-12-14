import { useCallback } from 'react'
import {
  Button as AriaButton,
  ToggleButton as AriaToggleButton,
  type ButtonProps as AriaButtonProps,
  type ToggleButtonProps as AriaToggleButtonProps,
} from 'react-aria-components'

// The app's buttons: react-aria's, so every one of them behaves the same on touch, mouse and keyboard. A press is
// only a press once the finger lifts without having started a scroll or a sheet drag, and while it is down the
// button carries `data-pressed`, which global.css paints the same way on every control (no per-button code).
// Style them with a plain class string, like a native <button>; `onPress` instead of `onClick`.

type Extra = {
  className?: string
  /** The hover tooltip. react-aria leaves `title` off its buttons, so it is set on the element here. */
  title?: string
  /** A short buzz as the finger lands (phones that can), for buttons floating on the map with no row around them. */
  haptic?: boolean
}

const buzz = () => navigator.vibrate?.(10)

/** A ref callback that writes `title` on the element. */
const useTitle = (title: string | undefined) =>
  useCallback(
    (el: HTMLElement | null) => {
      if (!el) return
      if (title) el.title = title
      else el.removeAttribute('title')
    },
    [title],
  )

type ButtonProps = Omit<AriaButtonProps, 'className'> & Extra
export function Button({ title, haptic, onPressStart, ...props }: ButtonProps) {
  return (
    <AriaButton
      {...props}
      onPressStart={haptic ? (e) => (buzz(), onPressStart?.(e)) : onPressStart}
      ref={useTitle(title)}
    />
  )
}

/** A button that stays on or off (a star, a picked card): `isSelected` gives it `aria-pressed` and `data-selected`. */
type ToggleButtonProps = Omit<AriaToggleButtonProps, 'className'> & Extra
export function ToggleButton({ title, ...props }: ToggleButtonProps) {
  return <AriaToggleButton {...props} ref={useTitle(title)} />
}
